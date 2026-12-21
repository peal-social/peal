import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import {
  hydrateLiveWorkspaceDetailed,
  mapDomainPostsViewToSamplePosts,
  savePostRpc,
} from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { HydrateWorkspaceCommand, SavePostCommand } from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { mergeHydratedWorkspace } from "../src/app/handlers/shared.ts";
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
        const reply = req.tag.includes("CreatePost") ? { postId } : null;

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
          targets: [{ platform: "linkedin" }],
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
});
