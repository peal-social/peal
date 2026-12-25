import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import {
  hydrateLiveWorkspaceDetailed,
  mapDomainPostsViewToSamplePosts,
  savePostRpc,
} from "../src/api/DomainRpcClient.ts";
import type { OAuthProvidersStatus } from "../src/api/PealBackendClient.ts";
import { OAuthProvidersResponseSchema, resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { HydrateWorkspaceCommand, SavePostCommand } from "../src/app/AppCommands.ts";
import { AppNavigation, postToDraft } from "../src/app/AppHelpers.ts";
import {
  isComposerDraftDirty,
  mapPublicReviewPayload,
  mergeHydratedWorkspace,
} from "../src/app/handlers/shared.ts";
import { ComposerView, evaluateComposerDraft } from "../src/features/composer/ComposerView.ts";
import { OverviewView } from "../src/features/overview/OverviewView.ts";
import { PublishView } from "../src/features/publish/PublishView.ts";
import { ExternalReviewView } from "../src/features/review/ExternalReviewView.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleConnection, SamplePost } from "../src/state/WorkspaceData.ts";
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

const WirePostPartSchema = Schema.Struct({
  altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  mediaIds: Schema.Array(Schema.String),
  text: Schema.String,
});

const WirePostTargetSchema = Schema.Struct({
  firstComment: Schema.optional(Schema.String),
  overrideParts: Schema.optional(Schema.Array(WirePostPartSchema)),
  platform: Schema.String,
  socialAccountId: Schema.optional(Schema.String),
  targetId: Schema.optional(Schema.String),
});

const WirePostCommandPayloadSchema = Schema.Struct({
  parts: Schema.Array(WirePostPartSchema),
  postId: Schema.String,
  targets: Schema.Array(WirePostTargetSchema),
});

const WirePostCommandEnvelopeSchema = Schema.Struct({
  input: Schema.optional(WirePostCommandPayloadSchema),
  parts: Schema.optional(Schema.Array(WirePostPartSchema)),
  postId: Schema.optional(Schema.String),
  targets: Schema.optional(Schema.Array(WirePostTargetSchema)),
});

const WirePostCommandEnvelopeJsonSchema = Schema.fromJsonString(WirePostCommandEnvelopeSchema);

const decodeWirePostPayload = (payloadJson: string) => {
  const envelope = Schema.decodeSync(WirePostCommandEnvelopeJsonSchema)(payloadJson);

  return {
    parts: envelope.input?.parts ?? envelope.parts ?? [],
    postId: envelope.input?.postId ?? envelope.postId ?? "post_1",
    targets: envelope.input?.targets ?? envelope.targets ?? [],
  };
};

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

let activeMockFetch: typeof fetch | null = null;
let mockFetchInstalled = false;

const withMockLiveBrowser = <A>(fn: () => A, pathname = "/northstar/publish"): A => {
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
    return fn();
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

const withMockLiveBrowserAsync = async <A>(
  fn: () => Promise<A>,
  pathname = "/northstar/publish",
): Promise<A> => {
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

const withMockLiveFetch = async <A>(
  handler: typeof fetch,
  fn: () => Promise<A>,
  pathname = "/northstar/publish",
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

const urlOfFetchInput = (input: string | URL | Request): string => {
  if (Predicate.isString(input)) {
    return input;
  }

  return input instanceof URL ? input.toString() : input.url;
};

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

const testConnections: readonly SampleConnection[] = [
  {
    expiresInDays: 30,
    handle: "@northstar",
    health: "connected",
    id: "conn_li",
    name: "Northstar LinkedIn",
    platform: "linkedin",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: 30,
    handle: "@northstar_ig",
    health: "connected",
    id: "conn_ig",
    name: "Northstar Instagram",
    platform: "instagram",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: null,
    handle: "@northstar_x",
    health: "connected",
    id: "conn_x",
    name: "Northstar X",
    platform: "x",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: null,
    handle: "northstar.bsky.social",
    health: "connected",
    id: "conn_bsky",
    name: "Northstar Bluesky",
    platform: "bluesky",
    xAnalyticsOptIn: false,
  },
];

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_fc_alt_test", "ws_northstar"),
  );

describe("Composer firstComment and media altTextByMediaId RPC wire & hydration", () => {
  it("sends firstComment (on comment-based targets only) and altTextByMediaId on both CreatePost and UpdatePost RPC payloads", async () => {
    const capturedCalls: CapturedRpcCall[] = [];

    const rpcHandler: typeof fetch = async (_input, init) => {
      const requests = await parseRpcRequests(init?.body);
      const responses = requests.map((req) => {
        const payloadJson = JSON.stringify(req.payload ?? {});
        capturedCalls.push({ payloadJson, tag: req.tag });
        const decoded = Schema.decodeOption(WirePostCommandEnvelopeJsonSchema)(payloadJson);
        const postId =
          decoded._tag === "Some"
            ? (decoded.value.input?.postId ?? decoded.value.postId ?? "post_1")
            : "post_1";
        const updateReply = req.tag.includes("UpdatePost") ? { revision: 1 } : null;
        const reply = req.tag.includes("CreatePost") ? { postId } : updateReply;

        return JSON.stringify({
          _tag: "Exit",
          exit: {
            _tag: "Success",
            value: {
              commandId: "cmd_ok",
              commits: [{ stream: "post", version: 1 }],
              reply,
              stream: "post",
              version: 1,
            },
          },
          requestId: req.id,
        });
      });

      return new Response(`${responses.join("\n")}\n`, {
        headers: { "content-type": "application/ndjson" },
        status: 200,
      });
    };

    const createRes = await withMockLiveFetch(rpcHandler, () =>
      savePostRpc({
        altTextByMediaId: {
          med_1: "  Lidar enclosure close-up  ",
          med_2: "   ",
          med_unattached: "Should not be sent",
        },
        connections: testConnections,
        editingPostId: null,
        firstComment: "  Benchmark details: https://peal.example/q4  ",
        instagramFormat: "feed",
        mediaIds: ["med_1", "med_2"],
        mode: "draft",
        pendingPostId: "post_wire_1",
        platforms: ["linkedin", "instagram", "x", "bluesky"],
        scheduledAt: null,
        text: "Launch announcement",
        threadFollowUp: "Reply 2/2 for thread platforms",
        tiktokMode: "directPost",
        timeZone: "UTC",
        workspaceId: "ws_northstar",
        xOverrideText: "Short X hook",
        xThreadFollowUpOverride: null,
      }),
    );

    assert.isTrue(createRes.ok);
    const createCall = capturedCalls.find((call) => call.tag.includes("CreatePost"));
    assert.isDefined(createCall);

    const createPayload = decodeWirePostPayload(createCall.payloadJson);
    assert.deepStrictEqual(createPayload.parts[0]?.altTextByMediaId, {
      med_1: "Lidar enclosure close-up",
    });
    assert.equal(
      createPayload.targets.find((t) => t.platform === "linkedin")?.firstComment,
      "Benchmark details: https://peal.example/q4",
    );
    assert.equal(
      createPayload.targets.find((t) => t.platform === "instagram")?.firstComment,
      "Benchmark details: https://peal.example/q4",
    );
    assert.isUndefined(createPayload.targets.find((t) => t.platform === "x")?.firstComment);
    assert.isUndefined(createPayload.targets.find((t) => t.platform === "bluesky")?.firstComment);
    assert.deepStrictEqual(
      createPayload.targets.find((t) => t.platform === "x")?.overrideParts?.[0]?.altTextByMediaId,
      { med_1: "Lidar enclosure close-up" },
    );

    capturedCalls.length = 0;

    const updateRes = await withMockLiveFetch(rpcHandler, () =>
      savePostRpc({
        altTextByMediaId: {
          med_1: "Updated lidar diagram",
        },
        connections: testConnections,
        editingPostId: "post_wire_1",
        firstComment: "Updated first comment",
        instagramFormat: "feed",
        mediaIds: ["med_1"],
        mode: "draft",
        platforms: ["linkedin", "x"],
        scheduledAt: null,
        text: "Updated launch announcement",
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "UTC",
        workspaceId: "ws_northstar",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      }),
    );

    assert.isTrue(updateRes.ok);
    const updateCall = capturedCalls.find((call) => call.tag.includes("UpdatePost"));
    assert.isDefined(updateCall);
    const updatePayload = decodeWirePostPayload(updateCall.payloadJson);
    assert.deepStrictEqual(updatePayload.parts[0]?.altTextByMediaId, {
      med_1: "Updated lidar diagram",
    });
    assert.equal(
      updatePayload.targets.find((t) => t.platform === "linkedin")?.firstComment,
      "Updated first comment",
    );
    assert.isUndefined(updatePayload.targets.find((t) => t.platform === "x")?.firstComment);
  });

  it("hydrates firstComment and altTextByMediaId back in hydrateLiveWorkspaceDetailed and mapDomainPostsViewToSamplePosts while keeping local fallback", async () => {
    const legacyExisting: SamplePost = {
      dayOfWeek: "Mon",
      draftPreservedOnFailure: false,
      failureReason: null,
      firstComment: "Local fallback first comment",
      id: "post_legacy_local",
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
      text: "Legacy post",
      threadFollowUp: "",
      tiktokMode: "directPost",
      title: "Legacy post",
      xOverrideText: "",
    };

    const mapped = mapDomainPostsViewToSamplePosts(
      {
        post_legacy_local: {
          parts: [{ mediaIds: [], text: "Legacy post" }],
          previewText: "Legacy post",
          scheduledAt: null,
          status: "draft",
        },
        post_server_1: {
          parts: [
            {
              altTextByMediaId: { med_remote_1: "Hydrated sensor photo alt text" },
              mediaIds: ["med_remote_1"],
              text: "Server synced post",
            },
          ],
          previewText: "Server synced post",
          scheduledAt: DateTime.makeUnsafe("2027-01-20T15:00:00.000Z"),
          status: "scheduled",
          targets: [
            {
              firstComment: "Server synced first comment",
              platform: "linkedin",
            },
          ],
        },
      },
      [legacyExisting],
      "UTC",
    );

    assert.equal(
      mapped.find((p) => p.id === "post_legacy_local")?.firstComment,
      "Local fallback first comment",
    );
    const serverPost = mapped.find((p) => p.id === "post_server_1");
    assert.equal(serverPost?.firstComment, "Server synced first comment");
    assert.deepStrictEqual(serverPost?.altTextByMediaId, {
      med_remote_1: "Hydrated sensor photo alt text",
    });

    // Server firstComment takes precedence over stale local firstComment during workspace merge.
    const emptyBase = makeEmptyWorkspaceRecord({
      id: "ws_hyd",
      name: "Hydration WS",
      slug: "hyd",
    });
    const merged = mergeHydratedWorkspace(
      "usr_hyd",
      {
        ...emptyBase,
        posts: [
          {
            ...legacyExisting,
            firstComment: "Stale local first comment",
            id: "post_server_1",
          },
        ],
      },
      {
        ...emptyBase,
        posts: mapped,
      },
      ["posts"],
    );
    assert.equal(
      merged.posts.find((p) => p.id === "post_server_1")?.firstComment,
      "Server synced first comment",
    );
    assert.deepStrictEqual(merged.posts.find((p) => p.id === "post_server_1")?.altTextByMediaId, {
      med_remote_1: "Hydrated sensor photo alt text",
    });

    // End-to-end hydrateLiveWorkspaceDetailed populates both post fields and media asset altText on a fresh device.
    const hydrated = await withMockLiveFetch(
      async (input, init) => {
        const url = urlOfFetchInput(input);
        if (url.includes("/rpc")) {
          const requests = await parseRpcRequests(init?.body);
          const responses = requests.map((req) => {
            const value = req.tag.includes("WorkspacePosts")
              ? {
                  posts: {
                    post_remote_1: {
                      partCount: 1,
                      parts: [
                        {
                          altTextByMediaId: { med_remote_1: "Hydrated media alt from server" },
                          mediaIds: ["med_remote_1"],
                          text: "Fresh device post",
                        },
                      ],
                      previewText: "Fresh device post",
                      scheduledAt: null,
                      status: "draft",
                      targetCount: 1,
                      targets: [
                        {
                          firstComment: "Hydrated first comment from server",
                          platform: "linkedin",
                          socialAccountId: "sa_li_1",
                          status: "pending",
                          targetId: "tgt_li_1",
                        },
                      ],
                      timeZone: null,
                    },
                  },
                }
              : null;

            return JSON.stringify({
              _tag: "Exit",
              exit: { _tag: "Success", value },
              requestId: req.id,
            });
          });

          return new Response(`${responses.join("\n")}\n`, {
            headers: { "content-type": "application/ndjson" },
            status: 200,
          });
        }

        if (url.includes("/media")) {
          return new Response(
            JSON.stringify({
              mediaAssets: [
                {
                  byteSize: 42_000,
                  contentType: "image/jpeg",
                  createdAtIso: "2026-12-20T00:00:00Z",
                  fileName: "sensor.jpg",
                  id: "med_remote_1",
                  objectKey: "ws_hyd/med_remote_1.jpg",
                  publicUrl: "/api/media/local/ws_hyd/med_remote_1.jpg",
                },
              ],
            }),
            { headers: { "content-type": "application/json" }, status: 200 },
          );
        }

        return new Response(JSON.stringify({}), {
          headers: { "content-type": "application/json" },
          status: 404,
        });
      },
      () =>
        hydrateLiveWorkspaceDetailed(
          "ws_hyd",
          makeEmptyWorkspaceRecord({ id: "ws_hyd", name: "Hydration WS", slug: "hyd" }),
          {
            email: "maya@northstar.example",
            id: "usr_maya",
            name: "Maya Chen",
            twoFactorEnabled: false,
          },
        ),
    );

    const hydratedPost = hydrated.workspace.posts.find((p) => p.id === "post_remote_1");
    assert.isDefined(hydratedPost);
    assert.equal(hydratedPost.firstComment, "Hydrated first comment from server");
    assert.deepStrictEqual(hydratedPost.altTextByMediaId, {
      med_remote_1: "Hydrated media alt from server",
    });
    const hydratedMedia = hydrated.workspace.mediaAssets.find((m) => m.id === "med_remote_1");
    assert.isDefined(hydratedMedia);
    assert.equal(hydratedMedia.altText, "Hydrated media alt from server");
  });

  it.effect(
    "dispatches SavePostCommand with composer firstComment and attached media altTextByMediaId from workspace media library",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const ws = snapshot.workspaces[0];
        assert.isDefined(ws);
        const s = yield* Story.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: ws.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${ws.slug}/publish/new`)));

        s.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          s.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: s.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: true,
              userId: "usr_maya",
              workspaces: [ws],
            }),
          );
          s.loaded("persistedWorkspace", s.model.snapshot);

          s.send(AppMessage.ChangedComposerText({ value: "Live composer save test" }));
          s.send(
            AppMessage.ChangedComposerFirstComment({
              value: "First comment from composer UI",
            }),
          );
          s.send(AppMessage.ToggledComposerMedia({ mediaId: "med_img_03" }));
          s.send(AppMessage.SavedComposerPost({ status: "draft" }));

          const pendingPostId = s.model.composerDraft.pendingPostId;
          if (!Predicate.isString(pendingPostId)) {
            assert.fail("Expected allocated pendingPostId");
            return;
          }

          s.resolve(
            SavePostCommand.make({
              altTextByMediaId: {
                med_img_03: "Close-up photo of lidar sensor enclosure in bright daylight",
              },
              connections: [...ws.connections],
              editingPostId: null,
              firstComment: "First comment from composer UI",
              instagramFormat: s.model.composerDraft.instagramFormat,
              mediaIds: ["med_img_03"],
              mode: "draft",
              pendingPostId,
              platforms: [...s.model.composerDraft.platforms],
              scheduledAt: null,
              text: "Live composer save test",
              threadFollowUp: "",
              tiktokMode: s.model.composerDraft.tiktokMode,
              timeZone: ws.timezone,
              title: "",
              workspaceId: ws.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: pendingPostId }, ok: true },
          );

          const saved = s.model.snapshot.workspaces[0]?.posts.find((p) => p.id === pendingPostId);
          assert.isDefined(saved);
          assert.equal(saved.firstComment, "First comment from composer UI");
          assert.deepStrictEqual(saved.altTextByMediaId, {
            med_img_03: "Close-up photo of lidar sensor enclosure in bright daylight",
          });

          s.resolve(
            AppNavigation.PublishPost.replace({
              params: { postId: pendingPostId, workspace: ws.slug },
            }),
            "navigated",
          );
          const currentWs = s.model.snapshot.workspaces[0];
          assert.isDefined(currentWs);
          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              refresh: {
                _tag: "Post",
                postId: pendingPostId,
                timeZone: ws.timezone,
              },
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: ws.id,
              workspaceName: ws.name,
              workspaceSlug: ws.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["posts"],
              workspace: currentWs,
            },
          );
        }, `/${ws.slug}/publish/new`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows First comment on in-review Publish cards (even when preview is hidden) and replaces quick Approve with Review on Overview",
    () =>
      Effect.gen(function* () {
        const baseSnapshot = makeInitialWorkspaceSnapshot();
        const baseWs = baseSnapshot.workspaces[0];
        assert.isDefined(baseWs);

        // 1. Publish view in full App shows "First comment: ..." on in-review cards alongside Approve even if preview is toggled off
        const publishScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({ params: { workspace: baseWs.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${baseWs.slug}/publish`)));

        publishScene.loaded("persistedWorkspace", baseSnapshot);
        publishScene
          .expect(
            Locator.text(
              "First comment: Shot on site in Ohio — original 4K bytes uploaded with zero re-compression.",
            ),
          )
          .toExist();
        publishScene
          .expect(
            Locator.text(
              "First comment: Full benchmark PDF & methodology notes in the comments below.",
            ),
          )
          .toBeAbsent();

        publishScene.click(HtmlLocator.role("button", { name: "Display" }));
        publishScene.click(HtmlLocator.role("button", { name: "Preview" }));
        publishScene
          .expect(
            Locator.text(
              "Behind the scenes: 60 seconds with the overnight pallet fleet running autonomously.",
            ),
          )
          .toBeAbsent();
        publishScene
          .expect(
            Locator.text(
              "First comment: Shot on site in Ohio — original 4K bytes uploaded with zero re-compression.",
            ),
          )
          .toExist();

        // 2. OverviewView shows titles only, so every post is opened before anyone can approve it
        const ytInReview: SamplePost = {
          dayOfWeek: "Fri",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "Chapters: 00:00 Overview, 02:15 Demo",
          id: "post_yt_in_review",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: ["med_reel_01"],
          platforms: ["youtube"],
          scheduledAt: null,
          scheduledAtLabel: "Draft",
          sortOrder: 1_797_600_000_000,
          status: "inReview",
          text: "Agent-drafted YouTube launch walkthrough",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Agent YouTube Launch",
          xOverrideText: "",
        };
        const liInReview: SamplePost = {
          dayOfWeek: "Fri",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "",
          id: "post_li_in_review",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: [],
          platforms: ["linkedin"],
          scheduledAt: null,
          scheduledAtLabel: "Draft",
          sortOrder: 1_797_610_000_000,
          status: "inReview",
          text: "LinkedIn Q4 engineering summary",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "LinkedIn Q4 Update",
          xOverrideText: "",
        };

        const overviewWorkspace = {
          ...baseWs,
          posts: [ytInReview, liInReview],
        };

        const OverviewProbeMessage = UiSchema.TaggedEnum({
          Noop: {},
          Opened: { postId: Schema.String },
        });

        const OverviewProbe = Html.component({
          message: OverviewProbeMessage,
          model: Schema.Struct({
            opened: Schema.Array(Schema.String),
          }),
          name: "OverviewYouTubeReviewProbe",
        }).make({
          init: ($) => $.set({ opened: [] }),
          update: {
            Noop: ($) => $.model,

            Opened: ($, { postId }) => $.evolve({ opened: (items) => [...items, postId] }),
          },
          view: (h, model) =>
            h.div.children(
              OverviewView(h, {
                onOpenAds: OverviewProbeMessage.Noop(),
                onOpenAnalytics: OverviewProbeMessage.Noop(),
                onOpenConnections: OverviewProbeMessage.Noop(),
                onOpenPost: (postId) => OverviewProbeMessage.Opened({ postId }),
                onOpenPublish: OverviewProbeMessage.Noop(),
                onOpenPublishQueue: OverviewProbeMessage.Noop(),
                onOpenSecurity: OverviewProbeMessage.Noop(),
                onRevokeReviewBatch: () => OverviewProbeMessage.Noop(),
                workspace: overviewWorkspace,
              }),
              h.p.children(`opened:${model.opened.join(",")}`),
            ),
        });

        const overviewScene = yield* HtmlScene.make(OverviewProbe, {});
        overviewScene.expect(HtmlLocator.role("button", { name: "Approve" })).toBeAbsent();

        // Review opens the post, on every network
        const reviewButtons = HtmlLocator.role("button", { name: "Review" });
        overviewScene.click(
          Locator.make("first Review button", (root) =>
            Locator.all(root, reviewButtons).slice(0, 1),
          ),
        );
        overviewScene.expect(Locator.text("opened:post_yt_in_review")).toExist();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "preserves and displays every distinct per-target firstComment across PublishView, ComposerView (Overview -> Review), and ExternalReviewView",
    () =>
      Effect.gen(function* () {
        const connections: readonly SampleConnection[] = [
          {
            expiresInDays: 30,
            handle: "@northstar_fb",
            health: "connected",
            id: "sa_fb_1",
            name: "Northstar FB",
            platform: "facebook",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar_main",
            health: "connected",
            id: "sa_yt_a",
            name: "Northstar Main YT",
            platform: "youtube",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar_clips",
            health: "connected",
            id: "sa_yt_b",
            name: "Northstar Clips YT",
            platform: "youtube",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: null,
            handle: "@northstar_x",
            health: "connected",
            id: "sa_x_1",
            name: "Northstar X",
            platform: "x",
            xAnalyticsOptIn: false,
          },
        ];

        const mappedPosts = mapDomainPostsViewToSamplePosts(
          {
            post_fb_yt_diff: {
              parts: [{ mediaIds: [], text: "Cross-posted launch video" }],
              previewText: "Cross-posted launch video",
              scheduledAt: null,
              status: "inReview",
              targets: [
                {
                  firstComment: "FB comment",
                  platform: "facebook",
                  socialAccountId: "sa_fb_1",
                  targetId: "tgt_fb_1",
                },
                {
                  firstComment: "YT comment",
                  platform: "youtube",
                  socialAccountId: "sa_yt_a",
                  targetId: "tgt_yt_1",
                },
              ],
            },
            post_two_yt: {
              parts: [{ mediaIds: [], text: "Dual-channel YouTube release" }],
              previewText: "Dual-channel YouTube release",
              scheduledAt: null,
              status: "inReview",
              targets: [
                {
                  firstComment: "YT A",
                  platform: "youtube",
                  socialAccountId: "sa_yt_a",
                  targetId: "tgt_yt_a",
                },
                {
                  firstComment: "YT B",
                  platform: "youtube",
                  socialAccountId: "sa_yt_b",
                  targetId: "tgt_yt_b",
                },
              ],
            },
            post_x_only_fc: {
              parts: [{ mediaIds: [], text: "X-only post with first comment" }],
              previewText: "X-only post with first comment",
              scheduledAt: null,
              status: "inReview",
              targets: [
                {
                  firstComment: "X comment",
                  platform: "x",
                  socialAccountId: "sa_x_1",
                  targetId: "tgt_x_only",
                },
              ],
            },
          },
          [],
          "UTC",
        );

        const fbYtPost = mappedPosts.find((p) => p.id === "post_fb_yt_diff");
        const twoYtPost = mappedPosts.find((p) => p.id === "post_two_yt");
        const xOnlyPost = mappedPosts.find((p) => p.id === "post_x_only_fc");
        assert.isDefined(fbYtPost);
        assert.isDefined(twoYtPost);
        assert.isDefined(xOnlyPost);

        assert.deepStrictEqual(fbYtPost.targetFirstComments, [
          { firstComment: "FB comment", platform: "facebook", socialAccountId: "sa_fb_1" },
          { firstComment: "YT comment", platform: "youtube", socialAccountId: "sa_yt_a" },
        ]);
        assert.deepStrictEqual(twoYtPost.targetFirstComments, [
          { firstComment: "YT A", platform: "youtube", socialAccountId: "sa_yt_a" },
          { firstComment: "YT B", platform: "youtube", socialAccountId: "sa_yt_b" },
        ]);
        assert.equal(xOnlyPost.firstComment, "X comment");
        assert.deepStrictEqual(xOnlyPost.targetFirstComments, [
          { firstComment: "X comment", platform: "x", socialAccountId: "sa_x_1" },
        ]);

        // 1. PublishView displays every distinct per-target comment on in-review cards
        const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });
        const fbYtDraft = postToDraft(fbYtPost, "UTC");

        const PublishProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "PublishPerTargetCommentsProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            PublishView(h, {
              activeFilterCategory: null,
              calendarRange: "week",
              composer: {
                connections,
                draft: fbYtDraft,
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
                previewPlatform: "facebook",
                savedNotice: null,
                timeZone: "UTC",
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
              onReviewPost: () => ProbeMessage.Noop(),
              onSelectCalendarRange: () => ProbeMessage.Noop(),
              onSelectViewMode: () => ProbeMessage.Noop(),
              onToggleDisplayProp: () => ProbeMessage.Noop(),
              onToggleFilterBarMenu: () => ProbeMessage.Noop(),
              onToggleRowMenu: () => ProbeMessage.Noop(),
              onToggleShowPublished: () => ProbeMessage.Noop(),
              openFilterBarMenu: null,
              openRowMenuId: null,
              platformFilter: "all",
              posts: mappedPosts,
              searchQuery: "",
              showPublished: true,
              sort: "soonest",
              statusFilter: "all",
              timezone: "UTC",
              viewMode: "list",
            }),
        });

        const publishProbeScene = yield* HtmlScene.make(PublishProbe, {});
        publishProbeScene.expect(Locator.text("First comment (Facebook): FB comment")).toExist();
        publishProbeScene.expect(Locator.text("First comment (YouTube): YT comment")).toExist();
        publishProbeScene
          .expect(Locator.text("First comment (YouTube · @northstar_main): YT A"))
          .toExist();
        publishProbeScene
          .expect(Locator.text("First comment (YouTube · @northstar_clips): YT B"))
          .toExist();
        publishProbeScene.expect(Locator.text("First comment: X comment")).toExist();

        // 2. ComposerView opened via postToDraft (Overview -> Review) shows all distinct per-target comments & X-only comments
        const renderComposerProbe = (post: SamplePost) => {
          const draft = postToDraft(post, "UTC");
          const evaluation = evaluateComposerDraft(draft, [], true, connections);

          return Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: `ComposerProbe_${post.id}`,
          }).make({
            init: ($) => $.set(null),
            update: { Noop: ($) => $.model },
            view: (h) =>
              ComposerView(
                h,
                {
                  connections,
                  draft,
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
                  previewPlatform: draft.platforms[0] ?? null,
                  savedNotice: null,
                  timeZone: "UTC",
                  xLinkPostsBlockedOnCloud: true,
                  youtubeFirstCommentEnabled: true,
                },
                evaluation,
              ),
          });
        };

        const fbYtComposerScene = yield* HtmlScene.make(renderComposerProbe(fbYtPost), {});
        fbYtComposerScene.expect(Locator.text("First comment (Facebook): FB comment")).toExist();
        fbYtComposerScene.expect(Locator.text("First comment (YouTube): YT comment")).toExist();

        const twoYtComposerScene = yield* HtmlScene.make(renderComposerProbe(twoYtPost), {});
        twoYtComposerScene
          .expect(Locator.text("First comment (YouTube · @northstar_main): YT A"))
          .toExist();
        twoYtComposerScene
          .expect(Locator.text("First comment (YouTube · @northstar_clips): YT B"))
          .toExist();

        const xComposerScene = yield* HtmlScene.make(renderComposerProbe(xOnlyPost), {});
        xComposerScene.expect(Locator.text("First comment: X comment")).toExist();

        // 3. ExternalReviewView renders all per-target comments (including PublicReviewLoaded payload path)
        const ReviewProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ExternalReviewPerTargetProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            ExternalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              posts: mappedPosts,
              reviewerName: "Jordan Client",
              token: "rev_tok_synthetic",
              workspaceName: "Northstar",
            }),
        });

        const reviewProbeScene = yield* HtmlScene.make(ReviewProbe, {});
        reviewProbeScene.expect(Locator.text("First comment (Facebook): FB comment")).toExist();
        reviewProbeScene.expect(Locator.text("First comment (YouTube): YT comment")).toExist();
        reviewProbeScene.expect(Locator.text("First comment (YouTube · sa_yt_a): YT A")).toExist();
        reviewProbeScene.expect(Locator.text("First comment (YouTube · sa_yt_b): YT B")).toExist();
        reviewProbeScene.expect(Locator.text("First comment: X comment")).toExist();

        // Also verify real mapPublicReviewPayload -> App PublicReviewLoaded preserves all targetFirstComments
        const mappedPublicReview = mapPublicReviewPayload("rev_multi_target_tok", {
          expiresAtIso: "2026-12-30T00:00:00Z",
          posts: [
            {
              partCount: 1,
              parts: [{ mediaIds: [], text: "Cross-posted launch video" }],
              postId: "post_fb_yt_diff",
              previewText: "Cross-posted launch video",
              scheduledAt: null,
              status: "inReview",
              targetCount: 2,
              targets: [
                {
                  firstComment: "FB comment",
                  platform: "facebook",
                  socialAccountId: "sa_fb_1",
                  targetId: "tgt_fb_1",
                },
                {
                  firstComment: "YT comment",
                  platform: "youtube",
                  socialAccountId: "sa_yt_a",
                  targetId: "tgt_yt_1",
                },
              ],
              timeZone: "UTC",
            },
            {
              partCount: 1,
              parts: [{ mediaIds: [], text: "Dual-channel YouTube release" }],
              postId: "post_two_yt",
              previewText: "Dual-channel YouTube release",
              scheduledAt: null,
              status: "inReview",
              targetCount: 2,
              targets: [
                {
                  firstComment: "YT A",
                  platform: "youtube",
                  socialAccountId: "sa_yt_a",
                  targetId: "tgt_yt_a",
                },
                {
                  firstComment: "YT B",
                  platform: "youtube",
                  socialAccountId: "sa_yt_b",
                  targetId: "tgt_yt_b",
                },
              ],
              timeZone: "UTC",
            },
            {
              partCount: 1,
              parts: [{ mediaIds: [], text: "X-only post with first comment" }],
              postId: "post_x_only_fc",
              previewText: "X-only post with first comment",
              scheduledAt: null,
              status: "inReview",
              targetCount: 1,
              targets: [
                {
                  firstComment: "X comment",
                  platform: "x",
                  socialAccountId: "sa_x_1",
                  targetId: "tgt_x_only",
                },
              ],
              timeZone: "UTC",
            },
          ],
          reviewBatchId: "rev_batch_1",
          timeZone: "UTC",
          title: "Q4 Multi-Target Batch",
          workspaceId: "ws_northstar",
        });

        assert.deepStrictEqual(
          mappedPublicReview.posts.find((p) => p.id === "post_fb_yt_diff")?.targetFirstComments,
          [
            { firstComment: "FB comment", platform: "facebook", socialAccountId: "sa_fb_1" },
            { firstComment: "YT comment", platform: "youtube", socialAccountId: "sa_yt_a" },
          ],
        );
        assert.deepStrictEqual(
          mappedPublicReview.posts.find((p) => p.id === "post_two_yt")?.targetFirstComments,
          [
            { firstComment: "YT A", platform: "youtube", socialAccountId: "sa_yt_a" },
            { firstComment: "YT B", platform: "youtube", socialAccountId: "sa_yt_b" },
          ],
        );
        assert.deepStrictEqual(
          mappedPublicReview.posts.find((p) => p.id === "post_x_only_fc")?.targetFirstComments,
          [{ firstComment: "X comment", platform: "x", socialAccountId: "sa_x_1" }],
        );

        const publicReviewStory = yield* Story.make(App, {
          route: AppRoute.Review({ params: { token: "rev_multi_target_tok" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/review/rev_multi_target_tok")));
        publicReviewStory.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        publicReviewStory.send(AppMessage.PublicReviewLoaded(mappedPublicReview));

        const loadedPosts = publicReviewStory.model.publicReview?.posts ?? [];
        assert.equal(loadedPosts.length, 3);
        assert.deepStrictEqual(
          loadedPosts.find((p) => p.id === "post_fb_yt_diff")?.targetFirstComments,
          [
            { firstComment: "FB comment", platform: "facebook", socialAccountId: "sa_fb_1" },
            { firstComment: "YT comment", platform: "youtube", socialAccountId: "sa_yt_a" },
          ],
        );
        assert.deepStrictEqual(
          loadedPosts.find((p) => p.id === "post_two_yt")?.targetFirstComments,
          [
            { firstComment: "YT A", platform: "youtube", socialAccountId: "sa_yt_a" },
            { firstComment: "YT B", platform: "youtube", socialAccountId: "sa_yt_b" },
          ],
        );
        assert.deepStrictEqual(
          loadedPosts.find((p) => p.id === "post_x_only_fc")?.targetFirstComments,
          [{ firstComment: "X comment", platform: "x", socialAccountId: "sa_x_1" }],
        );
      }).pipe(Effect.scoped),
  );

  it("roundtrips per-target firstComments and multi-account targets across all 4 save scenarios via UpdatePost RPC without overwriting or dropping targets", async () => {
    const connections: readonly SampleConnection[] = [
      {
        expiresInDays: 30,
        handle: "@northstar_fb",
        health: "connected",
        id: "sa_fb_1",
        name: "Northstar FB",
        platform: "facebook",
        xAnalyticsOptIn: false,
      },
      {
        expiresInDays: 30,
        handle: "@northstar_main",
        health: "connected",
        id: "sa_yt_a",
        name: "Northstar Main YT",
        platform: "youtube",
        xAnalyticsOptIn: false,
      },
      {
        expiresInDays: 30,
        handle: "@northstar_clips",
        health: "connected",
        id: "sa_yt_b",
        name: "Northstar Clips YT",
        platform: "youtube",
        xAnalyticsOptIn: false,
      },
      {
        expiresInDays: null,
        handle: "@northstar_x",
        health: "connected",
        id: "sa_x_1",
        name: "Northstar X",
        platform: "x",
        xAnalyticsOptIn: false,
      },
    ];

    const mapped = mapDomainPostsViewToSamplePosts(
      {
        post_s1_fb_yt: {
          parts: [{ mediaIds: [], text: "Scenario 1: FB + YT differing comments" }],
          previewText: "Scenario 1: FB + YT differing comments",
          scheduledAt: null,
          status: "inReview",
          targets: [
            {
              firstComment: "FB comment",
              platform: "facebook",
              socialAccountId: "sa_fb_1",
              targetId: "tgt_s1_fb",
            },
            {
              firstComment: "YT comment",
              platform: "youtube",
              socialAccountId: "sa_yt_a",
              targetId: "tgt_s1_yt",
            },
          ],
        },
        post_s2_two_yt: {
          parts: [{ mediaIds: [], text: "Scenario 2: Two YouTube accounts" }],
          previewText: "Scenario 2: Two YouTube accounts",
          scheduledAt: null,
          status: "inReview",
          targets: [
            {
              firstComment: "YT A",
              platform: "youtube",
              socialAccountId: "sa_yt_a",
              targetId: "tgt_s2_yt_a",
            },
            {
              firstComment: "YT B",
              platform: "youtube",
              socialAccountId: "sa_yt_b",
              targetId: "tgt_s2_yt_b",
            },
          ],
        },
        post_s3_fb_only_fc: {
          parts: [{ mediaIds: [], text: "Scenario 3: FB comment + YT none" }],
          previewText: "Scenario 3: FB comment + YT none",
          scheduledAt: null,
          status: "inReview",
          targets: [
            {
              firstComment: "FB comment",
              platform: "facebook",
              socialAccountId: "sa_fb_1",
              targetId: "tgt_s3_fb",
            },
            {
              platform: "youtube",
              socialAccountId: "sa_yt_a",
              targetId: "tgt_s3_yt",
            },
          ],
        },
        post_s4_x_fc_fb_none: {
          parts: [{ mediaIds: [], text: "Scenario 4: X comment + FB none" }],
          previewText: "Scenario 4: X comment + FB none",
          scheduledAt: null,
          status: "inReview",
          targets: [
            {
              firstComment: "X comment",
              platform: "x",
              socialAccountId: "sa_x_1",
              targetId: "tgt_s4_x",
            },
            {
              platform: "facebook",
              socialAccountId: "sa_fb_1",
              targetId: "tgt_s4_fb",
            },
          ],
        },
      },
      [],
      "UTC",
    );

    const capturedCalls: CapturedRpcCall[] = [];
    const rpcHandler: typeof fetch = async (_input, init) => {
      const requests = await parseRpcRequests(init?.body);
      const responses = requests.map((req) => {
        const payloadJson = JSON.stringify(req.payload ?? {});
        capturedCalls.push({ payloadJson, tag: req.tag });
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
    };

    const roundtripPost = async (postId: string) => {
      const post = mapped.find((item) => item.id === postId);
      assert.isDefined(post);
      const draft = postToDraft(post, "UTC");
      assert.equal(draft.firstComment, "");
      assert.isFalse(isComposerDraftDirty(draft, draft));
      const { targetFirstComments: _cleared, ...clearedDraft } = draft;
      assert.isTrue(isComposerDraftDirty(clearedDraft, draft));

      capturedCalls.length = 0;
      const res = await withMockLiveFetch(rpcHandler, () =>
        savePostRpc({
          connections,
          editingPostId: draft.editingPostId,
          existingTargetIdByKey: post.targetIdByKey,
          firstComment: draft.firstComment,
          instagramFormat: draft.instagramFormat,
          mediaIds: draft.mediaIds,
          mode: "draft",
          platforms: draft.platforms,
          scheduledAt: null,
          targetFirstComments: draft.targetFirstComments,
          text: draft.text,
          threadFollowUp: draft.threadFollowUp,
          tiktokMode: draft.tiktokMode,
          timeZone: "UTC",
          workspaceId: "ws_northstar",
          xOverrideText: draft.xOverrideText,
          xThreadFollowUpOverride: draft.xThreadFollowUpOverride ?? null,
        }),
      );
      assert.isTrue(res.ok);
      const updateCall = capturedCalls.find((call) => call.tag.includes("UpdatePost"));
      assert.isDefined(updateCall);
      return decodeWirePostPayload(updateCall.payloadJson);
    };

    // Scenario 1: FB "FB comment" + YT "YT comment"
    const s1 = await roundtripPost("post_s1_fb_yt");
    assert.deepStrictEqual(
      s1.targets.map((t) => ({
        firstComment: t.firstComment,
        platform: t.platform,
        socialAccountId: t.socialAccountId,
        targetId: t.targetId,
      })),
      [
        {
          firstComment: "FB comment",
          platform: "facebook",
          socialAccountId: "sa_fb_1",
          targetId: "tgt_s1_fb",
        },
        {
          firstComment: "YT comment",
          platform: "youtube",
          socialAccountId: "sa_yt_a",
          targetId: "tgt_s1_yt",
        },
      ],
    );

    // Scenario 2: Two YouTube accounts "YT A" and "YT B" both preserved
    const s2 = await roundtripPost("post_s2_two_yt");
    assert.deepStrictEqual(
      s2.targets.map((t) => ({
        firstComment: t.firstComment,
        platform: t.platform,
        socialAccountId: t.socialAccountId,
        targetId: t.targetId,
      })),
      [
        {
          firstComment: "YT A",
          platform: "youtube",
          socialAccountId: "sa_yt_a",
          targetId: "tgt_s2_yt_a",
        },
        {
          firstComment: "YT B",
          platform: "youtube",
          socialAccountId: "sa_yt_b",
          targetId: "tgt_s2_yt_b",
        },
      ],
    );

    // Scenario 3: FB "FB comment" + YT (no comment) -> YouTube stays without firstComment
    const s3 = await roundtripPost("post_s3_fb_only_fc");
    assert.deepStrictEqual(
      s3.targets.map((t) => ({
        firstComment: t.firstComment,
        platform: t.platform,
        socialAccountId: t.socialAccountId,
        targetId: t.targetId,
      })),
      [
        {
          firstComment: "FB comment",
          platform: "facebook",
          socialAccountId: "sa_fb_1",
          targetId: "tgt_s3_fb",
        },
        {
          firstComment: undefined,
          platform: "youtube",
          socialAccountId: "sa_yt_a",
          targetId: "tgt_s3_yt",
        },
      ],
    );

    // Scenario 4: X "X comment" + FB (no comment) -> kept on X, NOT copied onto Facebook
    const s4 = await roundtripPost("post_s4_x_fc_fb_none");
    assert.deepStrictEqual(
      s4.targets.map((t) => ({
        firstComment: t.firstComment,
        platform: t.platform,
        socialAccountId: t.socialAccountId,
        targetId: t.targetId,
      })),
      [
        {
          firstComment: "X comment",
          platform: "x",
          socialAccountId: "sa_x_1",
          targetId: "tgt_s4_x",
        },
        {
          firstComment: undefined,
          platform: "facebook",
          socialAccountId: "sa_fb_1",
          targetId: "tgt_s4_fb",
        },
      ],
    );
  });

  it.effect(
    "labels subset-only first comments by platform and warns in Composer that editing replaces per-target comments",
    () =>
      Effect.gen(function* () {
        const connections: readonly SampleConnection[] = [
          {
            expiresInDays: 30,
            handle: "@northstar_fb",
            health: "connected",
            id: "sa_fb_1",
            name: "Northstar FB",
            platform: "facebook",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar_yt",
            health: "connected",
            id: "sa_yt_a",
            name: "Northstar YT",
            platform: "youtube",
            xAnalyticsOptIn: false,
          },
        ];

        const [subsetPost] = mapDomainPostsViewToSamplePosts(
          {
            post_subset_fb_yt: {
              parts: [{ mediaIds: [], text: "Subset comment post" }],
              previewText: "Subset comment post",
              scheduledAt: null,
              status: "inReview",
              targets: [
                {
                  firstComment: "FB comment",
                  platform: "facebook",
                  socialAccountId: "sa_fb_1",
                  targetId: "tgt_sub_fb",
                },
                {
                  platform: "youtube",
                  socialAccountId: "sa_yt_a",
                  targetId: "tgt_sub_yt",
                },
              ],
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(subsetPost);

        const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });
        const draft = postToDraft(subsetPost, "UTC");
        const evaluation = evaluateComposerDraft(draft, [], true, connections);

        const SubsetComposerProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "SubsetFirstCommentComposerProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            ComposerView(
              h,
              {
                connections,
                draft,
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
                previewPlatform: "youtube",
                savedNotice: null,
                timeZone: "UTC",
                xLinkPostsBlockedOnCloud: true,
                youtubeFirstCommentEnabled: true,
              },
              evaluation,
            ),
        });

        const scene = yield* HtmlScene.make(SubsetComposerProbe, {});
        scene.expect(Locator.text("First comment (Facebook): FB comment")).toExist();
        scene.expect(Locator.text("Editing this field replaces per-target comments.")).toExist();
        scene.expect(HtmlLocator.role("textbox", { name: "First comment" })).toHaveValue("");

        // Same-platform multi-account subset: two YouTube accounts where only YT A has a comment
        const ytConnections: readonly SampleConnection[] = [
          {
            expiresInDays: 30,
            handle: "@northstar_main",
            health: "connected",
            id: "sa_yt_a",
            name: "Northstar Main YT",
            platform: "youtube",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar_clips",
            health: "connected",
            id: "sa_yt_b",
            name: "Northstar Clips YT",
            platform: "youtube",
            xAnalyticsOptIn: false,
          },
        ];

        const [ytSubsetPost] = mapDomainPostsViewToSamplePosts(
          {
            post_yt_subset: {
              parts: [{ mediaIds: [], text: "Two YT channels, one comment" }],
              previewText: "Two YT channels, one comment",
              scheduledAt: null,
              status: "inReview",
              targets: [
                {
                  firstComment: "YT A comment",
                  platform: "youtube",
                  socialAccountId: "sa_yt_a",
                  targetId: "tgt_yt_sub_a",
                },
                {
                  platform: "youtube",
                  socialAccountId: "sa_yt_b",
                  targetId: "tgt_yt_sub_b",
                },
              ],
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(ytSubsetPost);

        const ytSubsetDraft = postToDraft(ytSubsetPost, "UTC");
        assert.equal(ytSubsetDraft.firstComment, "");
        const ytSubsetEval = evaluateComposerDraft(ytSubsetDraft, [], true, ytConnections, true);
        const YtSubsetComposerProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "YtSubsetFirstCommentComposerProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            ComposerView(
              h,
              {
                connections: ytConnections,
                draft: ytSubsetDraft,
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
                previewPlatform: "youtube",
                savedNotice: null,
                timeZone: "UTC",
                xLinkPostsBlockedOnCloud: true,
                youtubeFirstCommentEnabled: true,
              },
              ytSubsetEval,
            ),
        });

        const ytSubsetScene = yield* HtmlScene.make(YtSubsetComposerProbe, {});
        ytSubsetScene
          .expect(Locator.text("First comment (YouTube · @northstar_main): YT A comment"))
          .toExist();
        ytSubsetScene
          .expect(Locator.text("Editing this field replaces per-target comments."))
          .toExist();
        ytSubsetScene
          .expect(HtmlLocator.role("textbox", { name: "First comment" }))
          .toHaveValue("");
      }).pipe(Effect.scoped),
  );

  it("recovers reconnected accounts on save, fails when no account is connected, and applies shared comments to newly added platforms", async () => {
    const capturedCalls: CapturedRpcCall[] = [];
    const rpcHandler: typeof fetch = async (_input, init) => {
      const requests = await parseRpcRequests(init?.body);
      const responses = requests.map((req) => {
        const payloadJson = JSON.stringify(req.payload ?? {});
        capturedCalls.push({ payloadJson, tag: req.tag });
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
    };

    // (a) Post targeted fb_old, only fb_new is connected -> save switches target to fb_new
    const [reconnectedPost] = mapDomainPostsViewToSamplePosts(
      {
        post_reconnect_fb: {
          parts: [{ mediaIds: [], text: "Reconnected Facebook post" }],
          previewText: "Reconnected Facebook post",
          scheduledAt: null,
          status: "inReview",
          targets: [
            {
              firstComment: "FB comment",
              platform: "facebook",
              socialAccountId: "fb_old",
              targetId: "tgt_fb_old",
            },
          ],
        },
      },
      [],
      "UTC",
    );
    assert.isDefined(reconnectedPost);

    const fbNewConn: readonly SampleConnection[] = [
      {
        expiresInDays: 30,
        handle: "@northstar_fb_new",
        health: "connected",
        id: "fb_new",
        name: "Northstar FB New",
        platform: "facebook",
        xAnalyticsOptIn: false,
      },
    ];

    capturedCalls.length = 0;
    const reconnectRes = await withMockLiveFetch(rpcHandler, () =>
      savePostRpc({
        connections: fbNewConn,
        editingPostId: reconnectedPost.id,
        existingTargetIdByKey: reconnectedPost.targetIdByKey,
        firstComment: reconnectedPost.firstComment,
        instagramFormat: "feed",
        mediaIds: [],
        mode: "draft",
        platforms: ["facebook"],
        scheduledAt: null,
        targetFirstComments: reconnectedPost.targetFirstComments,
        text: reconnectedPost.text,
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "UTC",
        workspaceId: "ws_northstar",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      }),
    );
    assert.isTrue(reconnectRes.ok);
    const reconnectUpdate = capturedCalls.find((c) => c.tag.includes("UpdatePost"));
    assert.isDefined(reconnectUpdate);
    const reconnectPayload = decodeWirePostPayload(reconnectUpdate.payloadJson);
    assert.deepStrictEqual(
      reconnectPayload.targets.map((t) => ({
        firstComment: t.firstComment,
        platform: t.platform,
        socialAccountId: t.socialAccountId,
      })),
      [{ firstComment: "FB comment", platform: "facebook", socialAccountId: "fb_new" }],
    );

    // (b) Post targeted fb_old, NO Facebook account connected -> save fails closed
    const disconnectedRes = await withMockLiveFetch(rpcHandler, () =>
      savePostRpc({
        connections: [],
        editingPostId: reconnectedPost.id,
        existingTargetIdByKey: reconnectedPost.targetIdByKey,
        firstComment: reconnectedPost.firstComment,
        instagramFormat: "feed",
        mediaIds: [],
        mode: "draft",
        platforms: ["facebook"],
        scheduledAt: null,
        targetFirstComments: reconnectedPost.targetFirstComments,
        text: reconnectedPost.text,
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "UTC",
        workspaceId: "ws_northstar",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      }),
    );
    assert.isFalse(disconnectedRes.ok);
    assert.include(disconnectedRes.error, "Connect at least one selected platform");

    // (c) Adding a platform to a single-shared-comment post applies draft.firstComment to the newly added platform
    const [sharedPost] = mapDomainPostsViewToSamplePosts(
      {
        post_shared_li: {
          parts: [{ mediaIds: [], text: "Shared comment launch post" }],
          previewText: "Shared comment launch post",
          scheduledAt: null,
          status: "draft",
          targets: [
            {
              firstComment: "Shared comment",
              platform: "linkedin",
              socialAccountId: "conn_li",
              targetId: "tgt_li_shared",
            },
          ],
        },
      },
      [],
      "UTC",
    );
    assert.isDefined(sharedPost);
    const sharedDraft = postToDraft(sharedPost, "UTC");
    assert.equal(sharedDraft.firstComment, "Shared comment");
    assert.isUndefined(sharedDraft.targetFirstComments);

    capturedCalls.length = 0;
    const addedPlatformRes = await withMockLiveFetch(rpcHandler, () =>
      savePostRpc({
        connections: testConnections,
        editingPostId: sharedDraft.editingPostId,
        existingTargetIdByKey: sharedPost.targetIdByKey,
        firstComment: sharedDraft.firstComment,
        instagramFormat: sharedDraft.instagramFormat,
        mediaIds: [],
        mode: "draft",
        platforms: ["linkedin", "instagram"],
        scheduledAt: null,
        targetFirstComments: sharedDraft.targetFirstComments,
        text: sharedDraft.text,
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "UTC",
        workspaceId: "ws_northstar",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      }),
    );
    assert.isTrue(addedPlatformRes.ok);
    const addedPlatformUpdate = capturedCalls.find((c) => c.tag.includes("UpdatePost"));
    assert.isDefined(addedPlatformUpdate);
    const addedPlatformPayload = decodeWirePostPayload(addedPlatformUpdate.payloadJson);
    assert.equal(
      addedPlatformPayload.targets.find((t) => t.platform === "linkedin")?.firstComment,
      "Shared comment",
    );
    assert.equal(
      addedPlatformPayload.targets.find((t) => t.platform === "instagram")?.firstComment,
      "Shared comment",
    );

    // (d) Ordinary X + LinkedIn ("Shared") post -> open in composer -> add Instagram -> save applies "Shared" to Instagram too
    const [xAndLiPost] = mapDomainPostsViewToSamplePosts(
      {
        post_x_and_li_shared: {
          parts: [{ mediaIds: [], text: "X + LinkedIn shared comment post" }],
          previewText: "X + LinkedIn shared comment post",
          scheduledAt: null,
          status: "draft",
          targets: [
            {
              platform: "x",
              socialAccountId: "conn_x",
              targetId: "tgt_x_shared",
            },
            {
              firstComment: "Shared",
              platform: "linkedin",
              socialAccountId: "conn_li",
              targetId: "tgt_li_with_x",
            },
          ],
        },
      },
      [],
      "UTC",
    );
    assert.isDefined(xAndLiPost);
    const xAndLiDraft = postToDraft(xAndLiPost, "UTC");
    assert.equal(xAndLiDraft.firstComment, "Shared");
    assert.isUndefined(xAndLiDraft.targetFirstComments);

    capturedCalls.length = 0;
    const xLiIgRes = await withMockLiveFetch(rpcHandler, () =>
      savePostRpc({
        connections: testConnections,
        editingPostId: xAndLiDraft.editingPostId,
        existingTargetIdByKey: xAndLiPost.targetIdByKey,
        firstComment: xAndLiDraft.firstComment,
        instagramFormat: xAndLiDraft.instagramFormat,
        mediaIds: [],
        mode: "draft",
        platforms: ["x", "linkedin", "instagram"],
        scheduledAt: null,
        targetFirstComments: xAndLiDraft.targetFirstComments,
        text: xAndLiDraft.text,
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "UTC",
        workspaceId: "ws_northstar",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      }),
    );
    assert.isTrue(xLiIgRes.ok);
    const xLiIgUpdate = capturedCalls.find((c) => c.tag.includes("UpdatePost"));
    assert.isDefined(xLiIgUpdate);
    const xLiIgPayload = decodeWirePostPayload(xLiIgUpdate.payloadJson);
    assert.isUndefined(xLiIgPayload.targets.find((t) => t.platform === "x")?.firstComment);
    assert.equal(
      xLiIgPayload.targets.find((t) => t.platform === "linkedin")?.firstComment,
      "Shared",
    );
    assert.equal(
      xLiIgPayload.targets.find((t) => t.platform === "instagram")?.firstComment,
      "Shared",
    );
  });

  it.effect(
    "drives App Story handlers for live save, single-comment replacement, DuplicatedPost, and non-live/demo save with per-target firstComments",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const baseWs = snapshot.workspaces[0];
        assert.isDefined(baseWs);

        const perTargetPost: SamplePost = {
          dayOfWeek: "Fri",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "FB comment",
          firstCommentSynced: true,
          id: "post_story_per_target",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: [],
          platforms: ["facebook", "youtube"],
          scheduledAt: null,
          scheduledAtLabel: "Draft",
          sortOrder: 1_797_650_000_000,
          status: "inReview",
          targetFirstComments: [
            { firstComment: "FB comment", platform: "facebook", socialAccountId: "conn_fb" },
            { firstComment: "YT comment", platform: "youtube", socialAccountId: "conn_yt" },
          ],
          targetIdByKey: {
            "facebook:conn_fb": "tgt_story_fb",
            "youtube:conn_yt": "tgt_story_yt",
          },
          text: "Story per-target launch post",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Story Per-Target Post",
          xOverrideText: "",
        };

        const storyConnections: readonly SampleConnection[] = [
          {
            expiresInDays: 30,
            handle: "@northstar_fb",
            health: "connected",
            id: "conn_fb",
            name: "Northstar FB",
            platform: "facebook",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar_yt",
            health: "connected",
            id: "conn_yt",
            name: "Northstar YT",
            platform: "youtube",
            xAnalyticsOptIn: false,
          },
        ];

        const customWs = {
          ...baseWs,
          connections: [...storyConnections],
          posts: [perTargetPost],
        };

        // 1. Live mode: OpenedPostInComposer -> SavedComposerPost preserves targetFirstComments,
        //    DuplicatedPost preserves targetFirstComments, and ChangedComposerFirstComment clears them & marks dirty.
        const liveStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: customWs.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${customWs.slug}/publish`)));
        liveStory.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          liveStory.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: liveStory.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: true,
              userId: "usr_maya",
              workspaces: [customWs],
            }),
          );
          liveStory.loaded("persistedWorkspace", liveStory.model.snapshot);

          liveStory.send(AppMessage.OpenedPostInComposer({ postId: perTargetPost.id }));
          liveStory.resolve(
            AppNavigation.PublishPost.push({
              params: { postId: perTargetPost.id, workspace: customWs.slug },
            }),
            "navigated",
          );

          assert.equal(liveStory.model.composerDraft.firstComment, "");
          assert.deepStrictEqual(
            liveStory.model.composerDraft.targetFirstComments,
            perTargetPost.targetFirstComments,
          );
          assert.isFalse(
            isComposerDraftDirty(
              liveStory.model.composerDraft,
              liveStory.model.composerBaselineDraft,
            ),
          );

          // Save without editing First comment -> SavePostCommand preserves targetFirstComments
          liveStory.send(AppMessage.SavedComposerPost({ status: "draft" }));
          liveStory.resolve(
            SavePostCommand.make({
              connections: [...storyConnections],
              editingPostId: perTargetPost.id,
              existingTargetIdByKey: perTargetPost.targetIdByKey,
              instagramFormat: "feed",
              mediaIds: [],
              mode: "draft",
              platforms: ["facebook", "youtube"],
              scheduledAt: null,
              targetFirstComments: [
                { firstComment: "FB comment", platform: "facebook", socialAccountId: "conn_fb" },
                { firstComment: "YT comment", platform: "youtube", socialAccountId: "conn_yt" },
              ],
              text: "Story per-target launch post",
              threadFollowUp: "",
              tiktokMode: "directPost",
              timeZone: customWs.timezone,
              title: "Story Per-Target Post",
              workspaceId: customWs.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: perTargetPost.id }, ok: true },
          );
          liveStory.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              refresh: {
                _tag: "Post",
                postId: perTargetPost.id,
                timeZone: customWs.timezone,
              },
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: customWs.id,
              workspaceName: customWs.name,
              workspaceSlug: customWs.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["posts"],
              workspace: liveStory.model.snapshot.workspaces[0] ?? customWs,
            },
          );

          const savedAfterLive = liveStory.model.snapshot.workspaces[0]?.posts.find(
            (p) => p.id === perTargetPost.id,
          );
          assert.deepStrictEqual(
            savedAfterLive?.targetFirstComments,
            perTargetPost.targetFirstComments,
          );

          // DuplicatedPost preserves targetFirstComments on both local copy and SavePostCommand
          liveStory.send(AppMessage.DuplicatedPost({ postId: perTargetPost.id }));
          liveStory.resolve(
            SavePostCommand.make({
              connections: [...storyConnections],
              editingPostId: null,
              existingTargetIdByKey: {
                "facebook:conn_fb": "tgt_facebook_conn_fb",
                "youtube:conn_yt": "tgt_youtube_conn_yt",
              },
              firstComment: "FB comment",
              instagramFormat: "feed",
              mediaIds: [],
              mode: "draft",
              platforms: ["facebook", "youtube"],
              scheduledAt: null,
              targetFirstComments: [
                { firstComment: "FB comment", platform: "facebook", socialAccountId: "conn_fb" },
                { firstComment: "YT comment", platform: "youtube", socialAccountId: "conn_yt" },
              ],
              text: "Story per-target launch post",
              threadFollowUp: "",
              tiktokMode: "directPost",
              timeZone: customWs.timezone,
              title: "Story Per-Target Post (Copy)",
              workspaceId: customWs.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: "post_copy_remote" }, ok: true },
          );

          const duplicatedCopy = liveStory.model.snapshot.workspaces[0]?.posts.find((p) =>
            p.title.endsWith("(Copy)"),
          );
          assert.isDefined(duplicatedCopy);
          assert.deepStrictEqual(
            duplicatedCopy.targetFirstComments,
            perTargetPost.targetFirstComments,
          );

          liveStory.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              refresh: {
                _tag: "Post",
                postId: "post_copy_remote",
                replacePostId: duplicatedCopy.id,
                timeZone: customWs.timezone,
              },
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: customWs.id,
              workspaceName: customWs.name,
              workspaceSlug: customWs.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["posts"],
              workspace: liveStory.model.snapshot.workspaces[0] ?? customWs,
            },
          );

          // Editing single First comment clears targetFirstComments and marks draft dirty
          liveStory.send(AppMessage.ChangedComposerFirstComment({ value: "Unified replacement" }));
          assert.isUndefined(liveStory.model.composerDraft.targetFirstComments);
          assert.isTrue(
            isComposerDraftDirty(
              liveStory.model.composerDraft,
              liveStory.model.composerBaselineDraft,
            ),
          );

          liveStory.send(AppMessage.SavedComposerPost({ status: "draft" }));
          liveStory.resolve(
            SavePostCommand.make({
              connections: [...storyConnections],
              editingPostId: perTargetPost.id,
              existingTargetIdByKey: perTargetPost.targetIdByKey,
              firstComment: "Unified replacement",
              instagramFormat: "feed",
              mediaIds: [],
              mode: "draft",
              platforms: ["facebook", "youtube"],
              scheduledAt: null,
              text: "Story per-target launch post",
              threadFollowUp: "",
              tiktokMode: "directPost",
              timeZone: customWs.timezone,
              title: "Story Per-Target Post",
              workspaceId: customWs.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: perTargetPost.id }, ok: true },
          );
          liveStory.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              refresh: {
                _tag: "Post",
                postId: perTargetPost.id,
                timeZone: customWs.timezone,
              },
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: customWs.id,
              workspaceName: customWs.name,
              workspaceSlug: customWs.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["posts"],
              workspace: liveStory.model.snapshot.workspaces[0] ?? customWs,
            },
          );
        }, `/${customWs.slug}/publish`);

        // 2. Non-live / demo mode SavedComposerPost preserves targetFirstComments locally
        const demoStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: customWs.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${customWs.slug}/publish`)));
        demoStory.loaded("persistedWorkspace", snapshot);
        demoStory.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: false,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: demoStory.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: true,
            userId: "usr_maya",
            workspaces: [customWs],
          }),
        );
        demoStory.loaded("persistedWorkspace", demoStory.model.snapshot);

        demoStory.send(AppMessage.OpenedPostInComposer({ postId: perTargetPost.id }));
        demoStory.resolve(
          AppNavigation.PublishPost.push({
            params: { postId: perTargetPost.id, workspace: customWs.slug },
          }),
          "navigated",
        );
        demoStory.send(AppMessage.SavedComposerPost({ status: "draft" }));

        const savedInDemo = demoStory.model.snapshot.workspaces[0]?.posts.find(
          (p) => p.id === perTargetPost.id,
        );
        assert.isDefined(savedInDemo);
        assert.deepStrictEqual(savedInDemo.targetFirstComments, perTargetPost.targetFirstComments);
        assert.equal(savedInDemo.firstComment, "FB comment");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hides the YouTube first-comment field when youtubeFirstCommentEnabled is false, shows the unavailable note alongside LinkedIn, excludes YouTube from preview, and preserves saved comments",
    () =>
      Effect.gen(function* () {
        // 1. OAuthProvidersResponseSchema accepts firstCommentEnabled true, false, and omitted (older server)
        const baseProvidersPayload = {
          ads: {
            google: { configured: true, developerTokenConfigured: true },
            meta: { configured: true, developerTokenConfigured: true },
          },
          social: {
            bluesky: { configured: true, mode: "app_password" },
            facebook: { configured: true, mode: "oauth2" },
            instagram: { configured: true, mode: "oauth2" },
            linkedin: { configured: true, mode: "oauth2" },
            threads: { configured: true, mode: "oauth2" },
            tiktok: { configured: true, mode: "oauth2" },
            x: { configured: true, mode: "oauth2" },
            youtube: { configured: true, mode: "oauth2" },
          },
        };
        const decodedOmitted = Schema.decodeSync(OAuthProvidersResponseSchema)(
          baseProvidersPayload,
        );
        assert.isUndefined(decodedOmitted.social.youtube.firstCommentEnabled);

        const providersOff: OAuthProvidersStatus = Schema.decodeSync(OAuthProvidersResponseSchema)({
          ...baseProvidersPayload,
          social: {
            ...baseProvidersPayload.social,
            youtube: { configured: true, firstCommentEnabled: false, mode: "oauth2" },
          },
        });
        assert.equal(providersOff.social.youtube.firstCommentEnabled, false);

        const providersOn: OAuthProvidersStatus = Schema.decodeSync(OAuthProvidersResponseSchema)({
          ...baseProvidersPayload,
          social: {
            ...baseProvidersPayload.social,
            youtube: { configured: true, firstCommentEnabled: true, mode: "oauth2" },
          },
        });
        assert.equal(providersOn.social.youtube.firstCommentEnabled, true);

        const connections: readonly SampleConnection[] = [
          {
            expiresInDays: 30,
            handle: "@northstar_yt",
            health: "connected",
            id: "sa_yt_gate",
            name: "Northstar YouTube",
            platform: "youtube",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar_yt_2",
            health: "connected",
            id: "sa_yt_gate_2",
            name: "Northstar YouTube Clips",
            platform: "youtube",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar_li",
            health: "connected",
            id: "sa_li_gate",
            name: "Northstar LinkedIn",
            platform: "linkedin",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar_x",
            health: "connected",
            id: "sa_x_gate",
            name: "Northstar X",
            platform: "x",
            xAnalyticsOptIn: false,
          },
        ];

        const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });
        const renderProbe = (input: {
          readonly firstComment: string;
          readonly name: string;
          readonly platforms: readonly ("linkedin" | "x" | "youtube")[];
          readonly previewPlatform: "linkedin" | "x" | "youtube";
          readonly targetFirstComments?: readonly {
            readonly firstComment: string;
            readonly platform: "linkedin" | "x" | "youtube";
            readonly socialAccountId: string;
          }[];
          readonly targetIdByKey?: Readonly<Record<string, string>>;
          readonly youtubeFirstCommentEnabled: boolean;
        }) => {
          const draft = {
            dayOfWeek: "Mon" as const,
            editingPostId: null,
            firstComment: input.firstComment,
            instagramFormat: "feed" as const,
            mediaIds: [],
            pendingPostId: null,
            platforms: [...input.platforms],
            scheduledAt: null,
            scheduledAtLabel: "Not scheduled",
            ...(input.targetFirstComments !== undefined
              ? { targetFirstComments: [...input.targetFirstComments] }
              : {}),
            ...(input.targetIdByKey !== undefined ? { targetIdByKey: input.targetIdByKey } : {}),
            text: "Launch video announcement",
            threadFollowUp: "",
            tiktokMode: "directPost" as const,
            title: "YouTube gate test",
            xLinkCapConfirmed: false,
            xOverrideText: "",
            xThreadFollowUpOverride: null,
          };
          const evaluation = evaluateComposerDraft(
            draft,
            [],
            true,
            connections,
            input.youtubeFirstCommentEnabled,
          );

          return Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: input.name,
          }).make({
            init: ($) => $.set(null),
            update: { Noop: ($) => $.model },
            view: (h) =>
              ComposerView(
                h,
                {
                  connections,
                  draft,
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
                  previewPlatform: input.previewPlatform,
                  savedNotice: null,
                  timeZone: "UTC",
                  xLinkPostsBlockedOnCloud: true,
                  youtubeFirstCommentEnabled: input.youtubeFirstCommentEnabled,
                },
                evaluation,
              ),
          });
        };

        // 2. Flag OFF + YouTube-only draft: no First comment field, no unavailable note, no comment in YouTube preview
        const ytOnlyOffScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "Saved YouTube comment",
            name: "YtOnlyOffProbe",
            platforms: ["youtube"],
            previewPlatform: "youtube",
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        ytOnlyOffScene.expect(HtmlLocator.role("textbox", { name: "First comment" })).toBeAbsent();
        ytOnlyOffScene
          .expect(
            Locator.text(
              "YouTube comments aren't available yet. Your video will publish without one.",
            ),
          )
          .toBeAbsent();
        ytOnlyOffScene.expect(Locator.text("Saved YouTube comment")).toBeAbsent();

        // 3. Flag OFF + YouTube + LinkedIn: First comment field + note shown; LinkedIn preview shows comment, YouTube preview omits it
        const ytLiLinkedInPreviewScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "Shared launch link",
            name: "YtLiOffLinkedInPreviewProbe",
            platforms: ["linkedin", "youtube"],
            previewPlatform: "linkedin",
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        ytLiLinkedInPreviewScene
          .expect(HtmlLocator.role("textbox", { name: "First comment" }))
          .toHaveValue("Shared launch link");
        ytLiLinkedInPreviewScene
          .expect(
            Locator.text(
              "YouTube comments aren't available yet. Your video will publish without one.",
            ),
          )
          .toExist();
        ytLiLinkedInPreviewScene.expect(Locator.text("Shared launch link")).toExist();

        const ytLiYouTubePreviewScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "Shared launch link",
            name: "YtLiOffYouTubePreviewProbe",
            platforms: ["linkedin", "youtube"],
            previewPlatform: "youtube",
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        ytLiYouTubePreviewScene
          .expect(
            Locator.text(
              "YouTube comments aren't available yet. Your video will publish without one.",
            ),
          )
          .toExist();
        ytLiYouTubePreviewScene.expect(Locator.text("Shared launch link")).toBeAbsent();

        // 4. Flag OFF + YouTube-only draft with differing targetFirstComments:
        // hides First comment field, hides Per-target first comments box, and keeps draft targets untouched
        const ytOnlyPerTargetComments = [
          {
            firstComment: "YT A comment",
            platform: "youtube" as const,
            socialAccountId: "sa_yt_gate",
          },
          {
            firstComment: "YT B comment",
            platform: "youtube" as const,
            socialAccountId: "sa_yt_gate_2",
          },
        ];
        const ytOnlyPerTargetOffScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "",
            name: "YtOnlyPerTargetOffProbe",
            platforms: ["youtube"],
            previewPlatform: "youtube",
            targetFirstComments: ytOnlyPerTargetComments,
            targetIdByKey: {
              "youtube:sa_yt_gate": "tgt_yt_a",
              "youtube:sa_yt_gate_2": "tgt_yt_b",
            },
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        ytOnlyPerTargetOffScene
          .expect(HtmlLocator.role("textbox", { name: "First comment" }))
          .toBeAbsent();
        ytOnlyPerTargetOffScene.expect(Locator.text("Per-target first comments")).toBeAbsent();
        ytOnlyPerTargetOffScene.expect(Locator.text("YT A comment")).toBeAbsent();
        ytOnlyPerTargetOffScene.expect(Locator.text("YT B comment")).toBeAbsent();

        // 5. Flag OFF + LinkedIn + YouTube draft with differing targetFirstComments:
        // displays LinkedIn comment and note, omits YouTube comment line from editor and preview
        const liYtPerTargetComments = [
          {
            firstComment: "LinkedIn target comment",
            platform: "linkedin" as const,
            socialAccountId: "sa_li_gate",
          },
          {
            firstComment: "YouTube hidden target comment",
            platform: "youtube" as const,
            socialAccountId: "sa_yt_gate",
          },
        ];
        const liYtPerTargetLinkedInScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "",
            name: "LiYtPerTargetOffLinkedInProbe",
            platforms: ["linkedin", "youtube"],
            previewPlatform: "linkedin",
            targetFirstComments: liYtPerTargetComments,
            targetIdByKey: {
              "linkedin:sa_li_gate": "tgt_li_1",
              "youtube:sa_yt_gate": "tgt_yt_1",
            },
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        liYtPerTargetLinkedInScene
          .expect(
            Locator.text(
              "YouTube comments aren't available yet. Your video will publish without one.",
            ),
          )
          .toExist();
        liYtPerTargetLinkedInScene
          .expect(Locator.text("First comment: LinkedIn target comment"))
          .toHaveCount(2);
        liYtPerTargetLinkedInScene
          .expect(Locator.text("YouTube hidden target comment"))
          .toBeAbsent();

        const liYtPerTargetYouTubeScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "",
            name: "LiYtPerTargetOffYouTubeProbe",
            platforms: ["linkedin", "youtube"],
            previewPlatform: "youtube",
            targetFirstComments: liYtPerTargetComments,
            targetIdByKey: {
              "linkedin:sa_li_gate": "tgt_li_1",
              "youtube:sa_yt_gate": "tgt_yt_1",
            },
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        // Only the left-column Per-target first comments summary shows LinkedIn's comment; YouTube preview omits it
        liYtPerTargetYouTubeScene
          .expect(Locator.text("First comment: LinkedIn target comment"))
          .toHaveCount(1);
        liYtPerTargetYouTubeScene
          .expect(Locator.text("YouTube hidden target comment"))
          .toBeAbsent();

        // 5b. Flag OFF + LinkedIn + YouTube differing targetFirstComments after deselecting YouTube:
        // hidden YouTube entry stays filtered out while underlying draft targetFirstComments remains intact
        const liDeselectedYtPerTargetOffScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "",
            name: "LiDeselectedYtPerTargetOffProbe",
            platforms: ["linkedin"],
            previewPlatform: "linkedin",
            targetFirstComments: liYtPerTargetComments,
            targetIdByKey: {
              "linkedin:sa_li_gate": "tgt_li_1",
              "youtube:sa_yt_gate": "tgt_yt_1",
            },
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        liDeselectedYtPerTargetOffScene
          .expect(Locator.text("First comment: LinkedIn target comment"))
          .toHaveCount(2);
        liDeselectedYtPerTargetOffScene
          .expect(Locator.text("YouTube hidden target comment"))
          .toBeAbsent();

        // 5c. Flag OFF + X + YouTube with a shared firstComment:
        // remaining platform (X) does not support first comments, so comment does not leak into X preview or per-target box
        const xYtSharedOffScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "YouTube shared comment",
            name: "XYtSharedOffProbe",
            platforms: ["x", "youtube"],
            previewPlatform: "x",
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        xYtSharedOffScene
          .expect(HtmlLocator.role("textbox", { name: "First comment" }))
          .toBeAbsent();
        xYtSharedOffScene.expect(Locator.text("Per-target first comments")).toBeAbsent();
        xYtSharedOffScene.expect(Locator.text("YouTube shared comment")).toBeAbsent();

        // 6. Flag OFF + X-only draft with a leftover shared firstComment (no YouTube selected):
        // preserves main behavior and still displays the saved comment box
        const xOnlyLeftoverOffScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "Leftover X shared comment",
            name: "XOnlyLeftoverOffProbe",
            platforms: ["x"],
            previewPlatform: "x",
            youtubeFirstCommentEnabled: false,
          }),
          {},
        );
        xOnlyLeftoverOffScene
          .expect(HtmlLocator.role("textbox", { name: "First comment" }))
          .toBeAbsent();
        xOnlyLeftoverOffScene.expect(Locator.text("Per-target first comments")).toExist();
        xOnlyLeftoverOffScene
          .expect(Locator.text("First comment: Leftover X shared comment"))
          .toExist();

        // 7. Flag ON + YouTube-only draft: First comment field and preview are restored without note
        const ytOnlyOnScene = yield* HtmlScene.make(
          renderProbe({
            firstComment: "Saved YouTube comment",
            name: "YtOnlyOnProbe",
            platforms: ["youtube"],
            previewPlatform: "youtube",
            youtubeFirstCommentEnabled: true,
          }),
          {},
        );
        ytOnlyOnScene
          .expect(HtmlLocator.role("textbox", { name: "First comment" }))
          .toHaveValue("Saved YouTube comment");
        ytOnlyOnScene
          .expect(
            Locator.text(
              "YouTube comments aren't available yet. Your video will publish without one.",
            ),
          )
          .toBeAbsent();
        ytOnlyOnScene.expect(Locator.text("Saved YouTube comment")).toExist();

        // 5. Full App story with oauthProviders.social.youtube.firstCommentEnabled = false:
        // opening and saving a YouTube-only draft preserves its saved firstComment intact
        const baseSnapshot = makeInitialWorkspaceSnapshot();
        const savedYtPost: SamplePost = {
          dayOfWeek: "Mon",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "Keep me until Google approves force-ssl",
          firstCommentSynced: true,
          id: "post_yt_saved_fc",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: [],
          platforms: ["youtube"],
          scheduledAt: null,
          scheduledAtLabel: "Not scheduled",
          sortOrder: 1_797_650_000_000,
          status: "draft",
          targetFirstComments: [
            {
              firstComment: "Keep me until Google approves force-ssl",
              platform: "youtube",
              socialAccountId: "sa_yt_gate",
            },
          ],
          targetIdByKey: { "youtube:sa_yt_gate": "tgt_yt_saved_fc" },
          text: "YouTube saved comment draft",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "YouTube Saved Comment Draft",
          xOverrideText: "",
        };
        const wsRecord = {
          ...makeEmptyWorkspaceRecord({
            id: "ws_yt_gate_story",
            name: "YT Gate Story",
            slug: "yt-gate-story",
          }),
          connections: [...connections],
          posts: [savedYtPost],
        };
        const snapshot = {
          ...baseSnapshot,
          activeWorkspaceId: wsRecord.id,
          workspaces: [wsRecord],
        };

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsRecord.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsRecord.slug}/publish`)));
        story.loaded("persistedWorkspace", snapshot);
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: false,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: providersOff,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: true,
            userId: "usr_maya",
            workspaces: [wsRecord],
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);

        story.send(AppMessage.OpenedPostInComposer({ postId: savedYtPost.id }));
        story.resolve(
          AppNavigation.PublishPost.push({
            params: { postId: savedYtPost.id, workspace: wsRecord.slug },
          }),
          "navigated",
        );
        assert.equal(story.model.composerDraft.firstComment, savedYtPost.firstComment);

        story.send(AppMessage.ChangedComposerText({ value: "Updated YouTube video description" }));
        story.send(AppMessage.SavedComposerPost({ status: "draft" }));

        const persistedPost = story.model.snapshot.workspaces[0]?.posts.find(
          (p) => p.id === savedYtPost.id,
        );
        assert.isDefined(persistedPost);
        assert.equal(persistedPost.text, "Updated YouTube video description");
        assert.equal(persistedPost.firstComment, "Keep me until Google approves force-ssl");
        assert.equal(
          postToDraft(persistedPost, wsRecord.timezone).firstComment,
          "Keep me until Google approves force-ssl",
        );
      }).pipe(Effect.scoped),
  );
});
