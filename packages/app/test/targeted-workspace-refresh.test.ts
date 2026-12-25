import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { hydrateLiveWorkspaceDetailed } from "../src/api/DomainRpcClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  CancelPostCommand,
  HydrateWorkspaceCommand,
  RenameWorkspaceCommand,
  RevokeWebhookCommand,
  SavePostCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { mergeHydratedWorkspace } from "../src/app/handlers/shared.ts";
import {
  cancelPendingWorkspaceMediaLocalMeta,
  clearWorkspacePersistence,
  flushPendingWorkspaceMediaLocalMeta,
  makeAppPersistenceLayer,
  readWorkspaceLocalMeta,
  readWorkspacePostsLocalMeta,
  saveWorkspaceLocalMeta,
  saveWorkspaceLogoColorLocalMeta,
  saveWorkspacePostsLocalMeta,
  scheduleWorkspaceMediaLocalMeta,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SamplePost, SampleWorkspace } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser, withLiveBrowser } from "./live-browser.ts";

const makeTestAppLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_targeted", "ws_northstar"),
  );

const makeMemoryStorage = () => {
  const store = new Map<string, string>();
  const setCalls: Array<{ readonly key: string; readonly bytes: number }> = [];
  const getCalls: Array<{ readonly key: string }> = [];

  const storage: Storage = {
    clear: () => {
      store.clear();
    },
    getItem: (key) => {
      getCalls.push({ key });

      return store.get(key) ?? null;
    },
    key: (index) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      setCalls.push({ bytes: value.length, key });
      store.set(key, value);
    },
  };

  return { getCalls, setCalls, storage, store };
};

const withMockLocalStorage = <T>(storage: Storage, run: () => T): T => {
  const original = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
    writable: true,
  });
  try {
    return run();
  } finally {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: original,
      writable: true,
    });
  }
};

const RpcTagLine = Schema.fromJsonString(Schema.Struct({ tag: Schema.String }));

const decodeRequestBodyText = (body: BodyInit | null | undefined): string => {
  if (Predicate.isString(body)) {
    return body;
  }
  if (body instanceof Uint8Array) {
    return new TextDecoder().decode(body);
  }
  if (body instanceof ArrayBuffer) {
    return new TextDecoder().decode(new Uint8Array(body));
  }

  return "";
};

const parseRpcTags = (body: BodyInit | null | undefined): readonly string[] => {
  const raw = decodeRequestBodyText(body);
  if (raw.length === 0) {
    return [];
  }

  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .flatMap((line) => {
      const decoded = Schema.decodeOption(RpcTagLine)(line);

      return Option.isSome(decoded) ? [decoded.value.tag] : [];
    });
};

const makeSyncedPost = (index: number): SamplePost => ({
  dayOfWeek: "Mon",
  draftPreservedOnFailure: true,
  failureReason: null,
  firstComment: "",
  firstCommentSynced: true,
  id: `post_bulk_${String(index)}`,
  instagramFormat: "feed",
  linkedAdCampaignId: null,
  liveVerified: true,
  liveVerifiedNote: null,
  mediaIds: [],
  partsSynced: true,
  platforms: ["linkedin"],
  scheduledAt: "2027-01-15T10:00:00.000Z",
  scheduledAtLabel: "Jan 15, 2027",
  sortOrder: 1_800_000_000_000 + index,
  status: "published",
  text: `Published post ${String(index)}`,
  threadFollowUp: "",
  tiktokMode: "directPost",
  title: `Published post ${String(index)}`,
  titleDerived: false,
  titleSynced: true,
  xOverrideText: "",
});

describe("targeted workspace refresh and localStorage persistence", () => {
  it.effect(
    "non-post actions refresh only their affected sections without re-fetching posts, while rollbacks fall back to full hydration",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const ws = snapshot.workspaces[0];
        assert.isDefined(ws);

        const s = yield* Story.make(App, {
          route: AppRoute.SettingsGeneral({ params: { workspace: ws.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${ws.slug}/settings/general`)));
        s.loaded("persistedWorkspace", snapshot);

        withLiveBrowser(`/${ws.slug}/settings/general`, () => {
          // 1. Rename workspace -> refreshes ONLY ["members"], never posts.
          s.send(AppMessage.ChangedWorkspaceNameDraft({ name: "Northstar Renamed" }));
          s.send(AppMessage.SavedWorkspaceIdentity());
          s.resolve(
            RenameWorkspaceCommand.make({
              name: "Northstar Renamed",
              timeZone: ws.timezone,
              workspaceId: ws.id,
            }),
            { data: undefined, ok: true },
          );
          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              refresh: { _tag: "Sections", sections: ["members"] },
              userEmail: s.model.snapshot.account.email,
              userId: s.model.snapshot.account.id ?? "",
              userName: s.model.snapshot.account.name,
              userTwoFactorEnabled: s.model.snapshot.account.mfaEnabled,
              workspaceId: ws.id,
              workspaceName: "Northstar Renamed",
              workspaceSlug: ws.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members"],
              workspace: { ...ws, name: "Northstar Renamed" },
            },
          );
          assert.strictEqual(s.model.snapshot.workspaces[0]?.name, "Northstar Renamed");
          assert.strictEqual(s.model.snapshot.workspaces[0]?.posts.length, ws.posts.length);

          // 2. Delete webhook -> refreshes ONLY ["webhooks"], never posts.
          const firstHook = ws.webhooks[0];
          assert.isDefined(firstHook);
          s.send(AppMessage.DeletedWebhook({ webhookId: firstHook.id }));
          s.resolve(RevokeWebhookCommand.make({ endpointId: firstHook.id, workspaceId: ws.id }), {
            data: undefined,
            ok: true,
          });
          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              refresh: { _tag: "Sections", sections: ["webhooks"] },
              userEmail: s.model.snapshot.account.email,
              userId: s.model.snapshot.account.id ?? "",
              userName: s.model.snapshot.account.name,
              userTwoFactorEnabled: s.model.snapshot.account.mfaEnabled,
              workspaceId: ws.id,
              workspaceName: "Northstar Renamed",
              workspaceSlug: ws.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["webhooks"],
              workspace: {
                ...ws,
                webhooks: ws.webhooks.filter((hook) => hook.id !== firstHook.id),
                webhooksSynced: true,
              },
            },
          );
          assert.isFalse(
            (s.model.snapshot.workspaces[0]?.webhooks ?? []).some(
              (hook) => hook.id === firstHook.id,
            ),
          );

          // 3. Rollback on server rejection -> ALWAYS falls back to full hydration (no `refresh`).
          const targetPost = ws.posts[0];
          assert.isDefined(targetPost);
          s.send(AppMessage.DeletedPost({ postId: targetPost.id }));
          s.resolve(CancelPostCommand.make({ postId: targetPost.id, workspaceId: ws.id }), {
            error: "Forbidden",
            ok: false,
            status: 403,
          });
          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: s.model.snapshot.account.email,
              userId: s.model.snapshot.account.id ?? "",
              userName: s.model.snapshot.account.name,
              userTwoFactorEnabled: s.model.snapshot.account.mfaEnabled,
              workspaceId: ws.id,
              workspaceName: "Northstar Renamed",
              workspaceSlug: ws.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["posts"],
              workspace: ws,
            },
          );
          assert.isTrue(
            (s.model.snapshot.workspaces[0]?.posts ?? []).some((post) => post.id === targetPost.id),
          );
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "post create, edit, and cancel merge single-post hydration cleanly without replacing unrelated posts",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const ws = snapshot.workspaces[0];
        assert.isDefined(ws);

        const s = yield* Story.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: ws.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${ws.slug}/publish/new`)));
        s.loaded("persistedWorkspace", snapshot);

        withLiveBrowser(`/${ws.slug}/publish/new`, () => {
          s.send(AppMessage.ChangedComposerTitle({ value: "Targeted Draft" }));
          s.send(AppMessage.ChangedComposerText({ value: "Only fetch this post" }));
          s.send(AppMessage.SavedComposerPost({ status: "draft" }));
          const pendingPostId = s.model.composerDraft.pendingPostId;
          assert.isString(pendingPostId);
          if (!Predicate.isString(pendingPostId)) {
            return;
          }

          s.resolve(SavePostCommand, { data: { postId: pendingPostId }, ok: true });
          s.resolve(
            AppNavigation.PublishPost.replace({
              params: { postId: pendingPostId, workspace: ws.slug },
            }),
            "navigated",
          );

          const singlePost: SamplePost = {
            ...makeSyncedPost(1),
            id: pendingPostId,
            scheduledAt: null,
            scheduledAtLabel: "Draft",
            status: "draft",
            text: "Only fetch this post (server canonical)",
            title: "Targeted Draft",
          };
          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              refresh: { _tag: "Post", postId: pendingPostId, timeZone: ws.timezone },
              userEmail: s.model.snapshot.account.email,
              userId: s.model.snapshot.account.id ?? "",
              userName: s.model.snapshot.account.name,
              userTwoFactorEnabled: s.model.snapshot.account.mfaEnabled,
              workspaceId: ws.id,
              workspaceName: ws.name,
              workspaceSlug: ws.slug,
            }),
            {
              error: null,
              failedSections: [],
              hydratedPostId: pendingPostId,
              loadedSections: ["post", "entitlements"],
              workspace: { ...ws, posts: [singlePost] },
            },
          );

          const postsAfterCreate = s.model.snapshot.workspaces[0]?.posts ?? [];
          assert.strictEqual(postsAfterCreate.length, ws.posts.length + 1);
          assert.strictEqual(
            postsAfterCreate.find((p) => p.id === pendingPostId)?.text,
            "Only fetch this post (server canonical)",
          );

          // Cancel that post -> single-post hydration with empty incoming posts removes ONLY that post.
          s.send(AppMessage.DeletedPost({ postId: pendingPostId }));
          s.resolve(CancelPostCommand.make({ postId: pendingPostId, workspaceId: ws.id }), {
            data: undefined,
            ok: true,
          });
          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              refresh: { _tag: "Post", postId: pendingPostId, timeZone: ws.timezone },
              userEmail: s.model.snapshot.account.email,
              userId: s.model.snapshot.account.id ?? "",
              userName: s.model.snapshot.account.name,
              userTwoFactorEnabled: s.model.snapshot.account.mfaEnabled,
              workspaceId: ws.id,
              workspaceName: ws.name,
              workspaceSlug: ws.slug,
            }),
            {
              error: null,
              failedSections: [],
              hydratedPostId: pendingPostId,
              loadedSections: ["post", "entitlements"],
              workspace: { ...ws, posts: [] },
            },
          );
          const postsAfterCancel = s.model.snapshot.workspaces[0]?.posts ?? [];
          assert.strictEqual(postsAfterCancel.length, ws.posts.length);
          assert.isUndefined(postsAfterCancel.find((p) => p.id === pendingPostId));
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "hydrateLiveWorkspaceDetailed fetches only /api/posts/:ws/:id + entitlements for Post refresh, falls back to full on 404, and skips WorkspacePosts for non-post sections",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* liveBrowser("/ws_1/publish");
          yield* Effect.promise(async () => {
            const requests: Array<{ readonly path: string; readonly rpcTags: readonly string[] }> =
              [];
            let singlePostStatus = 200;

            const resolveRequestUrl = (input: RequestInfo | URL): string => {
              if (Predicate.isString(input)) {
                return input;
              }
              if (input instanceof URL) {
                return input.toString();
              }

              return input.url;
            };

            const originalFetch = globalThis.fetch;
            const fakeFetch: typeof fetch = async (input, init) => {
              const rawUrl = resolveRequestUrl(input);
              const url = new URL(rawUrl, "https://app.peal.social");
              const rpcTags = parseRpcTags(init?.body);
              requests.push({ path: url.pathname, rpcTags });

              if (url.pathname === "/api/posts/ws_1/post_1") {
                if (singlePostStatus !== 200) {
                  return new Response(JSON.stringify({ error: "Not found" }), {
                    headers: { "content-type": "application/json" },
                    status: singlePostStatus,
                  });
                }

                return new Response(
                  JSON.stringify({
                    post: {
                      partCount: 1,
                      parts: [{ mediaIds: [], text: "Single post wire text" }],
                      previewText: "Single post wire text",
                      revision: 2,
                      scheduledAt: "2027-06-15T10:30:00.000Z",
                      status: "scheduled",
                      targetCount: 1,
                      targets: [
                        {
                          platform: "linkedin",
                          socialAccountId: "soc_li_1",
                          status: "pending",
                          targetId: "tgt_li_1",
                        },
                      ],
                      timeZone: "Europe/Paris",
                      title: "Single Post Title",
                    },
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                );
              }

              if (url.pathname === "/api/media/ws_1") {
                return new Response(JSON.stringify({ mediaAssets: [] }), {
                  headers: { "content-type": "application/json" },
                  status: 200,
                });
              }

              return new Response("", {
                headers: { "content-type": "application/x-ndjson" },
                status: 200,
              });
            };
            globalThis.fetch = Object.assign(fakeFetch, originalFetch);

            try {
              const base = makeEmptyWorkspaceRecord({
                id: "ws_1",
                name: "Acme",
                slug: "acme",
                timezone: "Europe/Paris",
              });
              const user = {
                email: "maya@acme.example",
                id: "usr_1",
                name: "Maya",
                twoFactorEnabled: false,
              };

              // 1. Single-post refresh hits ONLY /api/posts/ws_1/post_1 + WorkspaceEntitlements.get
              requests.length = 0;
              const postResult = await hydrateLiveWorkspaceDetailed("ws_1", base, user, {
                _tag: "Post",
                postId: "post_1",
                timeZone: "Europe/Paris",
              });
              assert.strictEqual(postResult.hydratedPostId, "post_1");
              assert.include(postResult.loadedSections, "post");
              assert.strictEqual(postResult.workspace.posts.length, 1);
              assert.strictEqual(postResult.workspace.posts[0]?.title, "Single Post Title");
              assert.strictEqual(postResult.workspace.posts[0]?.status, "scheduled");
              assert.isTrue(requests.some((r) => r.path === "/api/posts/ws_1/post_1"));
              assert.isTrue(requests.some((r) => r.rpcTags.includes("WorkspaceEntitlements.get")));
              assert.isFalse(requests.some((r) => r.path === "/api/enterprise/ws_1/state"));
              assert.isFalse(requests.some((r) => r.path === "/api/media/ws_1"));
              assert.isFalse(requests.some((r) => r.rpcTags.includes("WorkspacePosts.get")));

              // 2. Non-post section ["media"] hits ONLY /api/media/ws_1 (zero /rpc requests!)
              requests.length = 0;
              const mediaResult = await hydrateLiveWorkspaceDetailed("ws_1", base, user, {
                _tag: "Sections",
                sections: ["media"],
              });
              assert.deepStrictEqual(mediaResult.loadedSections, ["media"]);
              assert.deepStrictEqual(
                requests.map((r) => r.path),
                ["/api/media/ws_1"],
              );

              // 3. Non-post section ["members"] hits ONLY /rpc without WorkspacePosts.get or REST lists
              requests.length = 0;
              await hydrateLiveWorkspaceDetailed("ws_1", base, user, {
                _tag: "Sections",
                sections: ["members"],
              });
              assert.isFalse(requests.some((r) => r.path === "/api/enterprise/ws_1/state"));
              assert.isFalse(requests.some((r) => r.path === "/api/media/ws_1"));
              assert.isFalse(requests.some((r) => r.rpcTags.includes("WorkspacePosts.get")));
              assert.isTrue(requests.some((r) => r.rpcTags.includes("WorkspaceMembers.get")));

              // 4. Single-post 404 falls back cleanly to full workspace hydration
              requests.length = 0;
              singlePostStatus = 404;
              await hydrateLiveWorkspaceDetailed("ws_1", base, user, {
                _tag: "Post",
                postId: "post_1",
                timeZone: "Europe/Paris",
              });
              assert.isTrue(requests.some((r) => r.path === "/api/posts/ws_1/post_1"));
              assert.isTrue(requests.some((r) => r.rpcTags.includes("WorkspacePosts.get")));
            } finally {
              globalThis.fetch = originalFetch;
            }
          });
        }),
      ),
  );

  it.effect(
    "alt-text keystrokes do not rewrite localStorage per keystroke, preserve post metadata, and flush cleanly on route change without leaking across clearWorkspacePersistence",
    () =>
      Effect.gen(function* () {
        const mem = makeMemoryStorage();
        const snapshot = makeInitialWorkspaceSnapshot();
        const ws = snapshot.workspaces[0];
        assert.isDefined(ws);
        const mediaAsset = ws.mediaAssets[0];
        assert.isDefined(mediaAsset);

        const bulkPosts = Array.from({ length: 200 }, (_, i) => makeSyncedPost(i));
        const bulkWs: SampleWorkspace = { ...ws, posts: bulkPosts, postsSynced: true };
        const userId = "usr_alt_debounce";

        const s = yield* Story.make(App, {
          route: AppRoute.Media({ params: { workspace: ws.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${ws.slug}/media`)));
        s.loaded("persistedWorkspace", snapshot);

        withLiveBrowser(`/${ws.slug}/media`, () => {
          withMockLocalStorage(mem.storage, () => {
            saveWorkspaceLocalMeta(
              userId,
              ws.id,
              {
                postMetaById: {
                  post_keep: { firstComment: "Keep me intact", sortOrder: 123 },
                },
              },
              mem.storage,
            );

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
                twoFactorEnabled: false,
                userId,
                workspaces: [bulkWs],
              }),
            );
            s.loaded("persistedWorkspace", s.model.snapshot);

            mem.setCalls.length = 0;

            // Simulate typing 8 characters into alt-text input
            for (const text of [
              "H",
              "He",
              "Her",
              "Hero",
              "Hero ",
              "Hero i",
              "Hero im",
              "Hero img",
            ]) {
              s.send(AppMessage.UpdatedMediaAltText({ altText: text, assetId: mediaAsset.id }));
            }

            // ZERO synchronous localStorage writes during typing!
            assert.strictEqual(mem.setCalls.length, 0);
            assert.strictEqual(
              s.model.snapshot.workspaces[0]?.mediaAssets.find((a) => a.id === mediaAsset.id)
                ?.altText,
              "Hero img",
            );

            // Navigating away flushes ONCE to ONLY the `:media` key — never rewriting `:posts`!
            s.send(
              AppMessage.ChangedRoute({
                route: AppRoute.Publish({ params: { workspace: ws.slug }, search: {} }),
              }),
            );
            assert.strictEqual(mem.setCalls.length, 1);
            assert.strictEqual(mem.setCalls[0]?.key, `peal:${userId}:${ws.id}:media`);

            const persisted = readWorkspaceLocalMeta(userId, ws.id, mem.storage);
            assert.strictEqual(
              persisted?.mediaAssets?.find((a) => a.id === mediaAsset.id)?.altText,
              "Hero img",
            );
            assert.strictEqual(
              persisted?.postMetaById?.["post_keep"]?.firstComment,
              "Keep me intact",
            );

            // Editing alt-text then clearing workspace persistence cancels pending timer cleanly
            mem.setCalls.length = 0;
            s.send(
              AppMessage.UpdatedMediaAltText({ altText: "Transient", assetId: mediaAsset.id }),
            );
            clearWorkspacePersistence(userId, ws.id, mem.storage);
            flushPendingWorkspaceMediaLocalMeta(userId, ws.id);
            assert.strictEqual(mem.setCalls.length, 0);
            assert.isNull(readWorkspaceLocalMeta(userId, ws.id, mem.storage));
          });
        });
      }).pipe(Effect.scoped),
  );

  it("targeted members refresh preserves non-self member profiles while applying role and enterprise updates", () => {
    const base = makeInitialWorkspaceSnapshot().workspaces[0];
    assert.isDefined(base);
    const existing: SampleWorkspace = {
      ...base,
      members: [
        {
          email: "maya@northstar.example",
          id: "usr_maya",
          mfaEnabled: true,
          name: "Maya Chen",
          role: "owner",
        },
        {
          email: "sam@northstar.example",
          id: "usr_sam",
          mfaEnabled: true,
          name: "Sam Rivera",
          role: "editor",
        },
      ],
    };

    // Mirrors applyMembersViewData when "enterprise" is omitted from a targeted ["members"] refresh
    const incomingMembersOnly: SampleWorkspace = {
      ...makeEmptyWorkspaceRecord({
        id: existing.id,
        name: "Northstar Labs",
        slug: existing.slug,
      }),
      members: [
        {
          email: "maya@northstar.example",
          id: "usr_maya",
          mfaEnabled: true,
          name: "Maya Chen",
          role: "owner",
        },
        {
          email: "",
          id: "usr_sam",
          mfaEnabled: false,
          name: "usr_sam",
          role: "approver",
        },
      ],
      timezone: "Europe/Paris",
    };

    const merged = mergeHydratedWorkspace("usr_maya", existing, incomingMembersOnly, ["members"]);
    const sam = merged.members.find((m) => m.id === "usr_sam");
    assert.strictEqual(merged.name, "Northstar Labs");
    assert.strictEqual(merged.timezone, "Europe/Paris");
    assert.strictEqual(sam?.name, "Sam Rivera");
    assert.strictEqual(sam?.email, "sam@northstar.example");
    assert.strictEqual(sam?.mfaEnabled, true);
    assert.strictEqual(sam?.role, "approver");

    // When "enterprise" IS loaded alongside "members", authoritative profile changes win
    const incomingWithEnterprise: SampleWorkspace = {
      ...incomingMembersOnly,
      members: [
        ...incomingMembersOnly.members.filter((m) => m.id !== "usr_sam"),
        {
          email: "sam.new@northstar.example",
          id: "usr_sam",
          mfaEnabled: false,
          name: "Sam R.",
          role: "approver",
        },
      ],
    };
    const refreshed = mergeHydratedWorkspace("usr_maya", merged, incomingWithEnterprise, [
      "members",
      "enterprise",
    ]);
    const refreshedSam = refreshed.members.find((m) => m.id === "usr_sam");
    assert.strictEqual(refreshedSam?.name, "Sam R.");
    assert.strictEqual(refreshedSam?.email, "sam.new@northstar.example");
    assert.strictEqual(refreshedSam?.mfaEnabled, false);
  });

  it("legacy :meta migrates safely on logoColor save and never resurrects stale postMetaById on empty save", () => {
    const mem = makeMemoryStorage();
    const asset = makeInitialWorkspaceSnapshot().workspaces[0]?.mediaAssets[0];
    assert.isDefined(asset);

    // 1. Legacy :meta holding logoColor + mediaAssets + postMetaById survives saveWorkspaceLogoColorLocalMeta
    const legacyKey1 = "peal:usr_leg1:ws_leg1:meta";
    mem.store.set(
      legacyKey1,
      JSON.stringify({
        logoColor: "#111111",
        mediaAssets: [asset],
        postMetaById: {
          p_legacy: { firstComment: "Legacy comment", sortOrder: 7 },
        },
      }),
    );

    saveWorkspaceLogoColorLocalMeta("usr_leg1", "ws_leg1", "#222222", mem.storage);

    const migrated = readWorkspaceLocalMeta("usr_leg1", "ws_leg1", mem.storage);
    assert.strictEqual(migrated?.logoColor, "#222222");
    assert.strictEqual(migrated?.mediaAssets?.length, 1);
    assert.strictEqual(migrated?.mediaAssets?.[0]?.id, asset.id);
    assert.strictEqual(migrated?.postMetaById?.["p_legacy"]?.firstComment, "Legacy comment");

    // 2. Clearing sparse postMetaById scrubs legacy :meta.postMetaById so it never resurrects
    const legacyKey2 = "peal:usr_leg2:ws_leg2:meta";
    mem.store.set(
      legacyKey2,
      JSON.stringify({
        logoColor: "#333333",
        mediaAssets: [asset],
        postMetaById: {
          p_stale: { firstComment: "Should not resurrect" },
        },
      }),
    );

    saveWorkspacePostsLocalMeta("usr_leg2", "ws_leg2", {}, mem.storage);

    assert.isUndefined(readWorkspacePostsLocalMeta("usr_leg2", "ws_leg2", mem.storage));
    const afterEmpty = readWorkspaceLocalMeta("usr_leg2", "ws_leg2", mem.storage);
    assert.strictEqual(afterEmpty?.logoColor, "#333333");
    assert.strictEqual(afterEmpty?.mediaAssets?.[0]?.id, asset.id);
    assert.isUndefined(afterEmpty?.postMetaById);
  });

  it.live(
    "cancelled or replaced debounced media persist never writes stale data after sign-out or drain",
    () =>
      Effect.gen(function* () {
        const mem = makeMemoryStorage();
        const asset = makeInitialWorkspaceSnapshot().workspaces[0]?.mediaAssets[0];
        assert.isDefined(asset);

        const original = globalThis.localStorage;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            Object.defineProperty(globalThis, "localStorage", {
              configurable: true,
              value: mem.storage,
              writable: true,
            });
          }),
          () =>
            Effect.sync(() => {
              cancelPendingWorkspaceMediaLocalMeta();
              Object.defineProperty(globalThis, "localStorage", {
                configurable: true,
                value: original,
                writable: true,
              });
            }),
        );

        // Schedule a debounced write, then immediately clear (sign-out/erasure) and wait past 300ms
        scheduleWorkspaceMediaLocalMeta("usr_cancel", "ws_cancel", [
          { ...asset, altText: "Leaked after sign-out" },
        ]);
        clearWorkspacePersistence("usr_cancel", "ws_cancel", mem.storage);

        // Schedule v1 then immediately replace with v2; wait past debounce so only v2 lands once
        scheduleWorkspaceMediaLocalMeta("usr_replace", "ws_replace", [
          { ...asset, altText: "Stale v1" },
        ]);
        scheduleWorkspaceMediaLocalMeta("usr_replace", "ws_replace", [
          { ...asset, altText: "Fresh v2" },
        ]);

        yield* Effect.sleep("360 millis");

        assert.isNull(readWorkspaceLocalMeta("usr_cancel", "ws_cancel", mem.storage));
        const replaced = readWorkspaceLocalMeta("usr_replace", "ws_replace", mem.storage);
        assert.strictEqual(replaced?.mediaAssets?.[0]?.altText, "Fresh v2");
        assert.deepStrictEqual(
          mem.setCalls.map((call) => call.key),
          ["peal:usr_replace:ws_replace:media"],
        );
      }).pipe(Effect.scoped),
  );
});
