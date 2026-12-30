import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import {
  applyEntitlementsViewData,
  changeQueueSlotsRpc,
  hydrateLiveWorkspaceDetailed,
  mapDomainPostsViewToSamplePosts,
  registerWebhookEndpointRpc,
  revokeWebhookEndpointRpc,
  rotateWebhookEndpointRpc,
  savePostRpc,
} from "../src/api/DomainRpcClient.ts";
import { fetchPublicReviewBatchRemote, resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  CancelPostCommand,
  ChangeQueueSlotsCommand,
  hydrateAuthenticatedBundle,
  HydrateWorkspaceCommand,
  LoadPublicReviewCommand,
  ProposeAdChangeCommand,
  RevokeAccountSessionCommand,
  RevokeOtherAccountSessionsCommand,
  runUpdateAccountProfile,
  SavePostCommand,
  UpdateAccountProfileCommand,
} from "../src/app/AppCommands.ts";
import { activeWorkspaceOf, AppNavigation } from "../src/app/AppHelpers.ts";
import { mapPublicReviewPayload, mergeHydratedWorkspace } from "../src/app/handlers/shared.ts";
import { workspaceToastsOf } from "../src/app/WorkspaceToasts.ts";
import { adsView } from "../src/features/ads/AdsView.ts";
import { makeDefaultComposerDraft } from "../src/features/composer/ComposerView.ts";
import { publishView } from "../src/features/publish/PublishView.ts";
import { externalReviewView } from "../src/features/review/ExternalReviewView.ts";
import { developerWebhooksSettingsView } from "../src/features/settings/DeveloperSettingsViews.ts";
import {
  makeAppPersistenceLayer,
  readWorkspaceLocalMeta,
  saveWorkspaceLocalMeta,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type {
  SampleAdAccount,
  SampleConnection,
  SamplePost,
  SampleWorkspace,
} from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { restrictedSectionStatus } from "../src/state/WorkspaceSections.ts";

const ProbeMessage = UiSchema.TaggedEnum({
  Noop: {},
});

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

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_opus_fix5", workspaceId: "ws_northstar" }),
  );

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
    return fn({ localMap, sessionMap });
  } finally {
    Object.defineProperty(
      globalThis,
      "window",
      origWindow ?? { configurable: true, value: undefined, writable: true },
    );
    Object.defineProperty(
      globalThis,
      "location",
      origLocation ?? { configurable: true, value: undefined, writable: true },
    );
    Object.defineProperty(
      globalThis,
      "localStorage",
      origLocal ?? { configurable: true, value: undefined, writable: true },
    );
    Object.defineProperty(
      globalThis,
      "sessionStorage",
      origSession ?? { configurable: true, value: undefined, writable: true },
    );
  }
};

let activeMockFetch: typeof fetch | null = null;
let mockFetchInstalled = false;

const withMockLiveFetch = async <A>(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<A>,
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

  if (!mockFetchInstalled) {
    const baseFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) =>
        activeMockFetch !== null ? activeMockFetch(input, init) : baseFetch(input, init),
      baseFetch,
    );
    mockFetchInstalled = true;
  }

  const prevHandler = activeMockFetch;
  activeMockFetch = handler;
  resetRuntimeConfig();

  try {
    return await fn();
  } finally {
    activeMockFetch = prevHandler;
    resetRuntimeConfig();
    Object.defineProperty(
      globalThis,
      "window",
      origWindow ?? { configurable: true, value: undefined, writable: true },
    );
    Object.defineProperty(
      globalThis,
      "location",
      origLocation ?? { configurable: true, value: undefined, writable: true },
    );
    Object.defineProperty(
      globalThis,
      "localStorage",
      origLocal ?? { configurable: true, value: undefined, writable: true },
    );
    Object.defineProperty(
      globalThis,
      "sessionStorage",
      origSession ?? { configurable: true, value: undefined, writable: true },
    );
  }
};

const urlOfFetchInput = (input: RequestInfo | URL): string => {
  if (Predicate.isString(input)) {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }

  return input.url;
};

const parseRpcRequests = async (
  body: RequestInit["body"],
): Promise<
  readonly { readonly id: string | number; readonly payloadJson: string; readonly tag: string }[]
> => {
  let raw = "";
  if (Predicate.isString(body)) {
    raw = body;
  } else if (body instanceof Uint8Array) {
    raw = new TextDecoder().decode(body);
  } else if (body instanceof ArrayBuffer) {
    raw = new TextDecoder().decode(new Uint8Array(body));
  } else if (body instanceof Blob) {
    raw = await body.text();
  }

  const results: {
    readonly id: string | number;
    readonly payloadJson: string;
    readonly tag: string;
  }[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const maybeRequest = Schema.decodeOption(Schema.fromJsonString(RpcWireRequestSchema))(trimmed);
    if (
      maybeRequest._tag === "Some" &&
      maybeRequest.value._tag === "Request" &&
      maybeRequest.value.tag !== undefined
    ) {
      results.push({
        id: maybeRequest.value.id ?? "1",
        payloadJson: JSON.stringify(maybeRequest.value.payload ?? {}),
        tag: maybeRequest.value.tag,
      });
    }
  }

  return results;
};

const buildSampleConnections = (): readonly SampleConnection[] => [
  {
    expiresInDays: 55,
    handle: "northstar-co",
    health: "connected",
    id: "sa_li_northstar",
    name: "Northstar LinkedIn",
    platform: "linkedin",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: null,
    handle: "@northstar",
    health: "connected",
    id: "sa_x_northstar",
    name: "Northstar X",
    platform: "x",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: null,
    handle: "northstar.bsky.social",
    health: "connected",
    id: "sa_bsky_northstar",
    name: "Northstar Bluesky",
    platform: "bluesky",
    xAnalyticsOptIn: false,
  },
];

describe("OPUS-FIX-5: App & UI cross-PR regressions (N1–N12 + R2-F11)", () => {
  // ---------------------------------------------------------------------------
  // R4-N1: Escape or stray backdrop click protects dirty composer draft
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N1: RequestedComposerDismiss closes unchanged draft, protects dirty draft with toast, and ClosedComposer still discards intentionally",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: workspace.slug }, search: {} }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish`)));
        story.loaded("persistedWorkspace", snapshot);

        // 1. Open new post, leave untouched -> RequestedComposerDismiss closes cleanly
        story.send(AppMessage.OpenedNewPost());
        story.resolve(
          AppNavigation.PublishNew.push({ params: { workspace: workspace.slug } }),
          "navigated",
        );
        story.send(
          AppMessage.ChangedRoute({
            route: AppRoute.PublishNew({ params: { workspace: workspace.slug } }),
          }),
        );

        story.send(AppMessage.RequestedComposerDismiss());
        story.resolve(
          AppNavigation.Publish.push({
            params: { workspace: workspace.slug },
            search: { view: "list" },
          }),
          "navigated",
        );
        assert.isFalse(story.model.toasts.some((toast) => toast.title === "Unsaved changes"));

        // 2. Open new post, edit draft -> RequestedComposerDismiss keeps draft & shows Unsaved changes toast
        story.send(AppMessage.OpenedNewPost());
        story.resolve(
          AppNavigation.PublishNew.push({ params: { workspace: workspace.slug } }),
          "navigated",
        );
        story.send(
          AppMessage.ChangedRoute({
            route: AppRoute.PublishNew({ params: { workspace: workspace.slug } }),
          }),
        );
        story.send(AppMessage.ChangedComposerText({ value: "Important launch thread draft" }));

        story.send(AppMessage.RequestedComposerDismiss());
        assert.strictEqual(story.model.composerDraft.text, "Important launch thread draft");
        assert.strictEqual(story.model.route._tag, "PublishNew");
        assert.isTrue(story.model.toasts.some((toast) => toast.title === "Unsaved changes"));

        // 3. Explicit X close (ClosedComposer) still discards intentionally
        story.send(AppMessage.ClosedComposer());
        story.resolve(
          AppNavigation.Publish.push({
            params: { workspace: workspace.slug },
            search: { view: "list" },
          }),
          "navigated",
        );
        assert.strictEqual(story.model.composerDraft.text, "");
      }).pipe(Effect.scoped),
  );

  it.live(
    "R4-N1 real-DOM: typing into composer textarea and pressing Escape or clicking outside preserves draft text",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const play = yield* HtmlPlay.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: workspace.slug } }),
        });

        const bodyTextarea = Locator.attr("id", "composer-body");
        yield* play.type(bodyTextarea, "Synthetic release notes typed in composer");
        assert.strictEqual(
          play.root.model()?.composerDraft.text,
          "Synthetic release notes typed in composer",
        );

        // Press Escape while typing inside the composer textarea
        yield* play.press("Escape");
        assert.strictEqual(
          play.root.model()?.composerDraft.text,
          "Synthetic release notes typed in composer",
        );
        yield* play.expect(HtmlLocator.role("dialog", { name: "New post" })).toExist();

        // Dispatch outside backdrop click while dirty
        yield* play.click(Locator.attr("data-dialog-backdrop"));
        assert.strictEqual(
          play.root.model()?.composerDraft.text,
          "Synthetic release notes typed in composer",
        );
        yield* play.expect(HtmlLocator.role("dialog", { name: "New post" })).toExist();
        yield* play.expect(bodyTextarea).toHaveValue("Synthetic release notes typed in composer");
      }).pipe(Effect.provide([TestHost.layer(), makeTestAppLayer("/northstar/publish/new")])),
  );

  // ---------------------------------------------------------------------------
  // R4-N2: PostSavedRemote preserves mid-save edits and ignores stale Post A when user started Post B
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N2: typing during an in-flight save preserves mid-save edits across PostSavedRemote and ChangedRoute",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish/new`)));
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
              workspaces: [workspace],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.send(AppMessage.ChangedComposerTitle({ value: "Launch Post" }));
          story.send(AppMessage.ChangedComposerText({ value: "First paragraph" }));
          story.send(AppMessage.SavedComposerPost({ status: "draft" }));

          const pendingPostId = story.model.composerDraft.pendingPostId;
          assert.isString(pendingPostId);
          if (!Predicate.isString(pendingPostId)) {
            return;
          }

          // User keeps typing while SavePostCommand is still in flight
          story.keepPending(SavePostCommand);
          story.send(
            AppMessage.ChangedComposerText({ value: "First paragraph + live mid-save edit" }),
          );

          story.resolve(
            SavePostCommand.make({
              connections: [...workspace.connections],
              editingPostId: null,
              instagramFormat: story.model.composerDraft.instagramFormat,
              mediaIds: [],
              mode: "draft",
              pendingPostId,
              platforms: [...story.model.composerDraft.platforms],
              scheduledAt: null,
              text: "First paragraph",
              threadFollowUp: "",
              tiktokMode: story.model.composerDraft.tiktokMode,
              timeZone: workspace.timezone,
              title: "Launch Post",
              workspaceId: workspace.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: pendingPostId }, ok: true },
          );

          assert.strictEqual(story.model.composerDraft.editingPostId, pendingPostId);
          assert.isNull(story.model.composerDraft.pendingPostId);
          assert.strictEqual(
            story.model.composerDraft.text,
            "First paragraph + live mid-save edit",
          );

          // Route sync to PublishPost must NOT clobber live edits via postToDraft
          story.resolve(
            AppNavigation.PublishPost.replace({
              params: { postId: pendingPostId, workspace: workspace.slug },
            }),
            "navigated",
          );
          story.keepPending(HydrateWorkspaceCommand);
          story.send(
            AppMessage.ChangedRoute({
              route: AppRoute.PublishPost({
                params: { postId: pendingPostId, workspace: workspace.slug },
              }),
            }),
          );
          assert.strictEqual(
            story.model.composerDraft.text,
            "First paragraph + live mid-save edit",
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
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              workspaceSlug: workspace.slug,
            }),
            { error: null, failedSections: [], loadedSections: ["posts"], workspace: currentWs },
          );
        }, `/${workspace.slug}/publish/new`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "R4-N2: starting Post B during an in-flight save of Post A leaves Post B draft, notice, and route untouched",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish/new`)));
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
              workspaces: [workspace],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.send(AppMessage.ChangedComposerTitle({ value: "Post A" }));
          story.send(AppMessage.ChangedComposerText({ value: "Body of Post A" }));
          story.send(AppMessage.SavedComposerPost({ status: "draft" }));

          const postAId = story.model.composerDraft.pendingPostId;
          assert.isString(postAId);
          if (!Predicate.isString(postAId)) {
            return;
          }

          // While Post A is saving, user starts a fresh Post B
          story.keepPending(SavePostCommand);
          story.send(AppMessage.OpenedNewPost());
          story.resolve(
            AppNavigation.PublishNew.push({ params: { workspace: workspace.slug } }),
            "navigated",
          );
          story.send(AppMessage.ChangedComposerTitle({ value: "Post B" }));
          story.send(AppMessage.ChangedComposerText({ value: "Brand new Post B copy" }));

          // Post A save completes late
          story.resolve(
            SavePostCommand.make({
              connections: [...workspace.connections],
              editingPostId: null,
              instagramFormat: story.model.composerDraft.instagramFormat,
              mediaIds: [],
              mode: "draft",
              pendingPostId: postAId,
              platforms: [...story.model.composerDraft.platforms],
              scheduledAt: null,
              text: "Body of Post A",
              threadFollowUp: "",
              tiktokMode: story.model.composerDraft.tiktokMode,
              timeZone: workspace.timezone,
              title: "Post A",
              workspaceId: workspace.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: postAId }, ok: true },
          );

          // Post B stays completely untouched and no route redirect to Post A is queued!
          assert.isNull(story.model.composerDraft.editingPostId);
          assert.strictEqual(story.model.composerDraft.title, "Post B");
          assert.strictEqual(story.model.composerDraft.text, "Brand new Post B copy");
          assert.strictEqual(story.model.route._tag, "PublishNew");

          const currentWs = story.model.snapshot.workspaces[0];
          assert.isDefined(currentWs);
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              workspaceSlug: workspace.slug,
            }),
            { error: null, failedSections: [], loadedSections: ["posts"], workspace: currentWs },
          );
        }, `/${workspace.slug}/publish/new`);
      }).pipe(Effect.scoped),
  );

  // ---------------------------------------------------------------------------
  // R4-N3: Public review decodes media, targets[].firstComment, targets[].overrideParts, and formats date with TZ
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N3: public review decodes server media, firstComment, X overrideParts, and renders formatted date with timezone",
    () =>
      Effect.gen(function* () {
        const fetched = yield* Effect.promise(() =>
          withMockLiveFetch(
            async () =>
              new Response(
                JSON.stringify({
                  expiresAtIso: "2026-12-30T00:00:00.000Z",
                  posts: [
                    {
                      media: [
                        {
                          altText: "Release architecture diagram",
                          contentType: "image/png",
                          dimensions: "1600×900",
                          fileName: "release-arch.png",
                          id: "med_rev_1",
                          publicUrl: "https://cdn.peal.example/release-arch.png",
                        },
                      ],
                      partCount: 1,
                      parts: [
                        {
                          mediaIds: ["med_rev_1"],
                          text: "Full LinkedIn launch announcement with details.",
                        },
                      ],
                      postId: "post_rev_n3",
                      previewText: "Full LinkedIn launch announcement with details.",
                      scheduledAt: "2026-12-24T20:00:00.000Z",
                      status: "inReview",
                      targetCount: 2,
                      targets: [
                        {
                          firstComment: "Read the full engineering breakdown in the docs.",
                          platform: "linkedin",
                          socialAccountId: "sa_li_1",
                          targetId: "tgt_li_1",
                        },
                        {
                          overrideParts: [
                            {
                              mediaIds: ["med_rev_1"],
                              text: "Short punchy X launch copy without outbound links.",
                            },
                          ],
                          platform: "x",
                          socialAccountId: "sa_x_1",
                          targetId: "tgt_x_1",
                        },
                      ],
                      timeZone: "America/New_York",
                    },
                  ],
                  reviewBatchId: "rvb_n3",
                  title: "Q4 Launch Review",
                  workspaceId: "ws_1",
                }),
                { headers: { "content-type": "application/json" }, status: 200 },
              ),
            () => fetchPublicReviewBatchRemote("tok_public_n3_12345"),
          ),
        );

        assert.isTrue(fetched.ok);
        if (!fetched.ok) {
          return;
        }

        const mapped = mapPublicReviewPayload("tok_public_n3_12345", fetched.data);
        const mappedPost = mapped.posts[0];
        assert.isDefined(mappedPost);
        assert.strictEqual(
          mappedPost.firstComment,
          "Read the full engineering breakdown in the docs.",
        );
        assert.strictEqual(
          mappedPost.xOverrideText,
          "Short punchy X launch copy without outbound links.",
        );
        assert.strictEqual(mappedPost.scheduledAtLabel, "Thu, Dec 24 · 15:00 (America/New_York)");
        assert.notInclude(mappedPost.scheduledAtLabel, "2026-12-24T20:00:00.000Z");

        const ReviewProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ReviewN3Probe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            externalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              postMediaById: { [mappedPost.id]: mappedPost.media ?? [] },
              postPartsById: { [mappedPost.id]: mappedPost.parts ?? [] },
              posts: [
                {
                  dayOfWeek: "Thu",
                  draftPreservedOnFailure: false,
                  failureReason: null,
                  firstComment: mappedPost.firstComment ?? "",
                  id: mappedPost.id,
                  instagramFormat: "feed",
                  linkedAdCampaignId: null,
                  liveVerified: false,
                  liveVerifiedNote: null,
                  mediaIds: mappedPost.parts?.[0]?.mediaIds ?? [],
                  platforms: [...mappedPost.platforms],
                  scheduledAt: mappedPost.scheduledAt ?? null,
                  scheduledAtLabel: mappedPost.scheduledAtLabel,
                  sortOrder: 1,
                  status: "inReview",
                  text: mappedPost.text,
                  threadFollowUp: "",
                  tiktokMode: "directPost",
                  title: mappedPost.title,
                  xOverrideText: mappedPost.xOverrideText ?? "",
                },
              ],
              reviewerName: "Dana Sterling",
              token: "tok_public_n3_12345",
              title: mapped.title,
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(ReviewProbe, {});
        assert.include(html, 'src="https://cdn.peal.example/release-arch.png"');
        assert.include(html, "Short punchy X launch copy without outbound links.");
        assert.include(html, "First comment: Read the full engineering breakdown in the docs.");
        assert.include(html, "Thu, Dec 24 · 15:00 (America/New_York)");
        assert.notInclude(html, "2026-12-24T20:00:00.000Z");
      }),
  );

  // ---------------------------------------------------------------------------
  // R4-N4: Failed session revoke & SavedAccountIdentity roll back cleanly
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N4: rolls back account sessions on revoke failure and account name/email on profile save failure",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.AccountSettingsSecurity(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/security")));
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
              sessions: [...snapshot.account.sessions],
              twoFactorEnabled: true,
              userId: "usr_maya",
              workspaces: [workspace],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          const originalSessions = [...story.model.snapshot.account.sessions];
          assert.strictEqual(originalSessions.length, 3);

          // 1. Single session revoke fails -> sessions restored
          story.send(AppMessage.RevokedSession({ sessionId: "sess_iphone_safari" }));
          assert.strictEqual(story.model.snapshot.account.sessions.length, 2);
          story.resolve(RevokeAccountSessionCommand.make({ token: "sess_iphone_safari" }), {
            error: "Session store unavailable",
            ok: false,
            status: 503,
          });
          assert.deepStrictEqual(story.model.snapshot.account.sessions, originalSessions);
          assert.isTrue(story.model.toasts.some((toast) => toast.tone === "danger"));

          // 2. Revoke all other sessions fails -> sessions restored
          story.send(AppMessage.RevokedAllOtherSessions());
          assert.strictEqual(story.model.snapshot.account.sessions.length, 1);
          story.resolve(RevokeOtherAccountSessionsCommand.make({}), {
            error: "Rate limited",
            ok: false,
            status: 429,
          });
          assert.deepStrictEqual(story.model.snapshot.account.sessions, originalSessions);

          // 3. Account identity save fails -> name & email rolled back (both snapshot and drafts)
          story.send(AppMessage.ChangedAccountNameDraft({ name: "Maya Updated" }));
          story.send(AppMessage.ChangedAccountEmailDraft({ email: "new@northstar.example" }));
          story.send(AppMessage.SavedAccountIdentity());
          assert.strictEqual(story.model.snapshot.account.name, "Maya Updated");
          assert.strictEqual(story.model.snapshot.account.email, "new@northstar.example");

          story.resolve(
            UpdateAccountProfileCommand.make({
              emailChanged: true,
              name: "Maya Updated",
              newEmail: "new@northstar.example",
            }),
            { error: "Email already in use", nameSaved: false, ok: false },
          );
          assert.strictEqual(story.model.snapshot.account.name, "Maya Chen");
          assert.strictEqual(story.model.snapshot.account.email, "maya@northstar.example");
          assert.strictEqual(story.model.acctNameDraft, "Maya Chen");
          assert.strictEqual(story.model.acctEmailDraft, "maya@northstar.example");
          assert.isTrue(
            story.model.toasts.some(
              (toast) => toast.tone === "danger" && toast.description === "Email already in use",
            ),
          );
        }, "/account/security");
      }).pipe(Effect.scoped),
  );

  // ---------------------------------------------------------------------------
  // R4-N5: Partly failed boot marks summaryOnly to reload & local save preserves postMetaById
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N5: partly failed boot (posts failing) returns summaryOnly so hydration reloads, and media alt edit preserves postMetaById",
    () =>
      Effect.gen(function* () {
        const bundle = yield* Effect.promise(() =>
          withMockLiveFetch(
            async (input, init) => {
              const url = urlOfFetchInput(input);
              if (url.endsWith("/api/config")) {
                return new Response(
                  JSON.stringify({
                    apiUrl: "https://api.peal.example",
                    appUrl: "https://app.peal.example",
                    billingEnabled: false,
                    posthogHost: "https://eu.i.posthog.com",
                    posthogProxyPath: "/api/telemetry/ph",
                    posthogPublicKey: null,
                    providers: { github: false, google: false, saml: false },
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                );
              }
              if (url.endsWith("/api/session")) {
                return new Response(
                  JSON.stringify({
                    authenticated: true,
                    linkedProviders: [],
                    user: {
                      email: "maya@northstar.example",
                      id: "usr_maya",
                      name: "Maya Chen",
                      twoFactorEnabled: false,
                    },
                    workspaces: [{ id: "ws_boot_1", role: "owner" }],
                  }),
                  { headers: { "content-type": "application/json" }, status: 200 },
                );
              }
              if (url.endsWith("/api/oauth/providers")) {
                return new Response(JSON.stringify({}), { status: 404 });
              }
              if (url.includes("/rpc")) {
                const reqs = await parseRpcRequests(init?.body);
                const lines = reqs.map((request) => {
                  if (request.tag.includes("WorkspaceMembers")) {
                    return JSON.stringify({
                      _tag: "Exit",
                      exit: {
                        _tag: "Success",
                        value: {
                          invitations: {},
                          members: { usr_maya: "owner" },
                          name: "Northstar",
                          slug: "northstar",
                          timeZone: "UTC",
                        },
                      },
                      requestId: request.id,
                    });
                  }
                  if (request.tag.includes("WorkspacePosts")) {
                    return JSON.stringify({
                      _tag: "Exit",
                      exit: {
                        _tag: "Failure",
                        cause: { _tag: "Fail", error: { _tag: "Forbidden", reason: "Transient" } },
                      },
                      requestId: request.id,
                    });
                  }

                  return JSON.stringify({
                    _tag: "Exit",
                    exit: {
                      _tag: "Failure",
                      cause: { _tag: "Fail", error: { _tag: "Forbidden", reason: "Unavailable" } },
                    },
                    requestId: request.id,
                  });
                });

                return new Response(`${lines.join("\n")}\n`, {
                  headers: { "content-type": "application/ndjson" },
                  status: 200,
                });
              }

              return new Response(JSON.stringify({}), { status: 404 });
            },
            () => hydrateAuthenticatedBundle(),
          ),
        );

        const bootWs = bundle.workspaces[0];
        assert.isDefined(bootWs);
        assert.isTrue(bootWs.summaryOnly);
        assert.isUndefined(bootWs.postsSynced);

        // Now verify BrowserSessionHydrated triggers reload AND a media alt edit preserves stored postMetaById!
        const story = yield* Story.make(App, {
          route: AppRoute.Media({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/media")));
        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          saveWorkspaceLocalMeta(
            { userId: "usr_maya", workspaceId: bootWs.id },
            {
              postMetaById: {
                p1: { firstComment: "Keep me 1", title: "Post 1" },
                p2: { firstComment: "Keep me 2", title: "Post 2" },
                p3: { firstComment: "Keep me 3", title: "Post 3" },
                p4: { firstComment: "Keep me 4", title: "Post 4" },
              },
            },
          );

          const bootWsWithMedia: SampleWorkspace = {
            ...bootWs,
            mediaAssets: [
              {
                altText: "hero.png",
                byteSize: 1200,
                contentType: "image/png",
                dimensions: "1200×630",
                durationLabel: null,
                filename: "hero.png",
                id: "med_boot_1",
                zeroRecompression: true,
              },
            ],
          };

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
              twoFactorEnabled: false,
              userId: "usr_maya",
              workspaces: [bootWsWithMedia],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          // Edit media alt text before posts reload finishes -> must NOT wipe postMetaById!
          story.keepPending(HydrateWorkspaceCommand);
          story.send(
            AppMessage.UpdatedMediaAltText({
              altText: "Updated hero diagram",
              assetId: "med_boot_1",
            }),
          );

          const persisted = readWorkspaceLocalMeta({ userId: "usr_maya", workspaceId: bootWs.id });
          assert.isDefined(persisted?.postMetaById);
          assert.strictEqual(Object.keys(persisted?.postMetaById ?? {}).length, 4);
          assert.strictEqual(persisted?.postMetaById?.["p1"]?.firstComment, "Keep me 1");

          // Verify the reload command was issued because summaryOnly was true!
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: bootWs.id,
              workspaceName: bootWs.name,
              workspaceSlug: bootWs.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "posts", "connections"],
              workspace: { ...bootWsWithMedia, postsSynced: true, summaryOnly: false },
            },
          );
        }, "/northstar/media");
      }).pipe(Effect.scoped),
  );

  // ---------------------------------------------------------------------------
  // R4-N6: Direct link /beta/publish/<id> in non-first workspace hydrates composer draft
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N6: direct link to /:workspace/publish/:postId in second workspace populates composer draft once hydrated",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const alpha = snapshot.workspaces[0];
        assert.isDefined(alpha);

        const betaSummary = makeEmptyWorkspaceRecord({
          id: "ws_beta",
          name: "Beta Studio",
          slug: "beta",
          timezone: "Europe/Paris",
        });
        const betaPost: SamplePost = {
          dayOfWeek: "Wed",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "Beta comment",
          id: "post_beta_42",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: [],
          platforms: ["linkedin", "x"],
          scheduledAt: "2026-12-23T14:00:00.000Z",
          scheduledAtLabel: "Wed, Dec 23 · 15:00",
          sortOrder: 1,
          status: "scheduled",
          text: "Direct-linked post in Beta workspace",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Beta Launch",
          xOverrideText: "",
        };

        const story = yield* Story.make(App, {
          route: AppRoute.PublishPost({ params: { postId: "post_beta_42", workspace: "beta" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/beta/publish/post_beta_42")));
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
              twoFactorEnabled: false,
              userId: "usr_maya",
              workspaces: [alpha, { ...betaSummary, summaryOnly: true }],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          assert.isNull(story.model.composerDraft.editingPostId);

          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: "ws_beta",
              workspaceName: "Beta Studio",
              workspaceSlug: "beta",
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "posts", "connections"],
              workspace: {
                ...betaSummary,
                connections: [...buildSampleConnections()],
                posts: [betaPost],
                postsSynced: true,
                summaryOnly: false,
              },
            },
          );

          assert.strictEqual(story.model.composerDraft.editingPostId, "post_beta_42");
          assert.strictEqual(
            story.model.composerDraft.text,
            "Direct-linked post in Beta workspace",
          );
          assert.strictEqual(story.model.composerPreviewPlatform, "linkedin");
        }, "/beta/publish/post_beta_42");
      }).pipe(Effect.scoped),
  );

  // ---------------------------------------------------------------------------
  // R4-N7: X/Bluesky self-reply never leaks as a first comment on comment-based networks
  // ---------------------------------------------------------------------------
  it("R4-N7: sends single-part overrideParts on LinkedIn when self-reply is set without firstComment, while X receives both parts", async () => {
    const capturedCalls: { readonly payloadJson: string; readonly tag: string }[] = [];

    const result = await withMockLiveFetch(
      async (_input, init) => {
        const reqs = await parseRpcRequests(init?.body);
        const lines = reqs.map((request) => {
          capturedCalls.push({ payloadJson: request.payloadJson, tag: request.tag });
          const decoded = decodeWirePostPayload(request.payloadJson);

          return JSON.stringify({
            _tag: "Exit",
            exit: {
              _tag: "Success",
              value: {
                commandId: "cmd_ok",
                commits: [{ stream: "post", version: 1 }],
                reply: request.tag.includes("CreatePost")
                  ? { postId: decoded.postId }
                  : { revision: 1 },
                stream: "post",
                version: 1,
              },
            },
            requestId: request.id,
          });
        });

        return new Response(`${lines.join("\n")}\n`, {
          headers: { "content-type": "application/ndjson" },
          status: 200,
        });
      },
      () =>
        savePostRpc({
          connections: buildSampleConnections(),
          editingPostId: null,
          firstComment: "",
          instagramFormat: "feed",
          mediaIds: [],
          mode: "draft",
          platforms: ["linkedin", "x"],
          scheduledAt: null,
          text: "Primary launch announcement",
          threadFollowUp: "X-only self-reply link thread part",
          tiktokMode: "directPost",
          timeZone: "UTC",
          workspaceId: "ws_n7",
          xOverrideText: "",
          xThreadFollowUpOverride: null,
        }),
    );

    assert.isTrue(result.ok);
    const createCall = capturedCalls.find((call) => call.tag.includes("CreatePost"));
    assert.isDefined(createCall);
    const payload = decodeWirePostPayload(createCall.payloadJson);
    assert.strictEqual(payload.parts.length, 2);

    const linkedInTarget = payload.targets.find((target) => target.platform === "linkedin");
    const xTarget = payload.targets.find((target) => target.platform === "x");
    assert.isDefined(linkedInTarget);
    assert.isDefined(xTarget);
    assert.isUndefined(linkedInTarget.firstComment);
    assert.strictEqual(linkedInTarget.overrideParts?.length, 1);
    assert.strictEqual(linkedInTarget.overrideParts?.[0]?.text, "Primary launch announcement");
    assert.isUndefined(xTarget.overrideParts);
  });

  // ---------------------------------------------------------------------------
  // R4-N8: Unknown ad account currency disables actions; JPY/EUR boost budgets & copy respect native currency
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N8: unknown currency disables caps/writes/boost with reconnect notice, while JPY sends 5000 (¥5,000) and EUR formats in €",
    () =>
      Effect.gen(function* () {
        // 1. Hydration preserves currency: null when domain account.currency is omitted (never falls back to ceiling.currency USD)
        const hydrated = yield* Effect.promise(() =>
          withMockLiveFetch(
            async (input, init) => {
              const url = urlOfFetchInput(input);
              if (url.includes("/rpc")) {
                const reqs = await parseRpcRequests(init?.body);
                const lines = reqs.map((request) => {
                  const value = request.tag.includes("WorkspaceAds")
                    ? {
                        accounts: {
                          ad_legacy_unknown: {
                            ceiling: {
                              currency: "USD",
                              dailyBudgetCapCents: 0,
                              monthlySpendCeilingCents: 0,
                            },
                            currentMonthSpendCents: 0,
                            displayName: "Legacy Meta Account",
                            network: "meta",
                            status: "connectedReadOnly",
                          },
                        },
                        proposals: {},
                      }
                    : null;

                  return JSON.stringify({
                    _tag: "Exit",
                    exit: { _tag: "Success", value },
                    requestId: request.id,
                  });
                });

                return new Response(`${lines.join("\n")}\n`, {
                  headers: { "content-type": "application/ndjson" },
                  status: 200,
                });
              }

              return new Response(JSON.stringify({}), { status: 404 });
            },
            () =>
              hydrateLiveWorkspaceDetailed(
                "ws_n8",
                makeEmptyWorkspaceRecord({ id: "ws_n8", name: "N8", slug: "n8" }),
                null,
              ),
          ),
        );

        const mappedLegacy = hydrated.workspace.adAccounts[0];
        assert.isDefined(mappedLegacy);
        assert.isNull(mappedLegacy.currency);

        const samplePost: SamplePost = {
          dayOfWeek: "Mon",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "",
          id: "post_boost_1",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: true,
          liveVerifiedNote: null,
          mediaIds: [],
          platforms: ["instagram"],
          publishedMetaTargets: [
            {
              platform: "instagram",
              platformAccountId: "17841400000000001",
              platformPostId: "18000000000000001",
              socialAccountId: "sa_ig",
            },
          ],
          scheduledAt: null,
          scheduledAtLabel: "Published",
          sortOrder: 1,
          status: "published",
          text: "Boost candidate",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Launch Reel",
          xOverrideText: "",
        };

        const renderAdsHtml = (account: SampleAdAccount, tab: "accounts" | "overview") => {
          const Probe = Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: "AdsCurrencyProbe",
          }).make({
            init: ($) => $.set(null),
            update: { Noop: ($) => $.model },
            view: (h) =>
              adsView(h, {
                accounts: [account],
                activeMetric: "spend",
                activeTab: tab,
                boostPost: samplePost,
                campaigns: [],
                chartRange: "14d",
                hoveredChartIndex: null,
                onApproveProposal: () => ProbeMessage.Noop(),
                onChangeAccountDailyCap: () => ProbeMessage.Noop(),
                onChangeAccountMonthlyCeiling: () => ProbeMessage.Noop(),
                onCreateBoostProposal: () => ProbeMessage.Noop(),
                onDismissBoostPrompt: ProbeMessage.Noop(),
                onHoverChartPoint: () => ProbeMessage.Noop(),
                onRejectProposal: () => ProbeMessage.Noop(),
                onChangeBoostDraft: () => ProbeMessage.Noop(),
                onResolveOutcome: () => ProbeMessage.Noop(),
                onRollbackProposal: () => ProbeMessage.Noop(),
                onSaveAccountCaps: () => ProbeMessage.Noop(),
                onSelectChartRange: () => ProbeMessage.Noop(),
                onSelectMetric: () => ProbeMessage.Noop(),
                onSelectTab: () => ProbeMessage.Noop(),
                onToggleAccountWrites: () => ProbeMessage.Noop(),
                proposals: [],
              }),
          });

          return HtmlServer.renderToHtml(Probe, {});
        };

        // 2. Unknown-currency account view disables caps, writes, and boost & displays reconnect message
        const unknownHtml = (yield* renderAdsHtml(mappedLegacy, "accounts")).html;
        assert.include(unknownHtml, "Reconnect this ad account so Peal can read its currency.");
        assert.include(unknownHtml, 'id="ad-daily-cap-ad_legacy_unknown"');
        assert.include(unknownHtml, "disabled");
        assert.notInclude(unknownHtml, "$50/day");

        // 3. The EUR boost form asks for euros
        const eurAccount: SampleAdAccount = {
          currency: "EUR",
          currentMonthSpendCents: 0,
          dailyBudgetCapCents: 10_000,
          id: "ad_meta_eur",
          monthlySpendCeilingCents: 100_000,
          name: "Paris Meta Ads",
          network: "meta",
          status: "writesApproved",
        };
        const eurHtml = (yield* renderAdsHtml(eurAccount, "overview")).html;
        assert.include(eurHtml, "Daily budget (EUR)");
        assert.include(eurHtml, 'value="50"');
        assert.include(eurHtml, "the campaign starts paused");

        // 4. Story test: JPY boost sends 5000 formatted as ¥5,000, while unknown currency blocks boost/caps/writes
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);
        const jpyAccount: SampleAdAccount = {
          currency: "JPY",
          currentMonthSpendCents: 0,
          dailyBudgetCapCents: 10_000,
          id: "ad_meta_jpy",
          monthlySpendCeilingCents: 100_000,
          name: "Tokyo Meta Ads",
          network: "meta",
          status: "writesApproved",
        };
        const jpyWs: SampleWorkspace = {
          ...workspace,
          adAccounts: [jpyAccount],
          posts: [samplePost],
        };

        const story = yield* Story.make(App, {
          route: AppRoute.Ads({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/ads`)));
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
              workspaces: [jpyWs],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.send(AppMessage.CreatedBoostProposal({ postId: "post_boost_1" }));
          const proposed = story.pending.find(({ command }) => command.name === "ProposeAdChange");
          assert.deepInclude(proposed?.command.args, {
            adAccountId: "ad_meta_jpy",
            estimatedDailySpendDeltaCents: 0,
            kind: "boostOrganicPost",
            linkedPostId: "post_boost_1",
            proposedDailyBudgetCents: 5000,
            proposedValue: "Boost: Launch Reel",
            rationale: 'Boost "Launch Reel" at ¥5,000/day for 7 days.',
            targetRef: "ig:17841400000000001:18000000000000001",
            workspaceId: workspace.id,
          });
          story.resolve(ProposeAdChangeCommand, {
            data: { proposalId: "prop_jpy_1" },
            ok: true,
          });
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              workspaceSlug: workspace.slug,
            }),
            { error: null, failedSections: [], loadedSections: ["ads"], workspace: jpyWs },
          );
          // Unknown-currency account blocks boost, caps save, and writes toggle without firing RPCs
          const unknownWs: SampleWorkspace = {
            ...workspace,
            adAccounts: [mappedLegacy],
            posts: [samplePost],
          };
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
              workspaces: [unknownWs],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.send(AppMessage.CreatedBoostProposal({ postId: "post_boost_1" }));
          story.send(AppMessage.SavedAdAccountCaps({ accountId: mappedLegacy.id }));
          story.send(
            AppMessage.ToggledAdAccountWrites({ accountId: mappedLegacy.id, enableWrites: true }),
          );
          assert.isTrue(story.model.toasts.some((toast) => toast.title === "Currency unknown"));
          assert.strictEqual(
            story.model.snapshot.workspaces[0]?.adAccounts[0]?.status,
            "connectedReadOnly",
          );
        }, `/${workspace.slug}/ads`);
      }).pipe(Effect.scoped),
  );

  // ---------------------------------------------------------------------------
  // R4-N9: Removing a failed platform reuses existing published target's ID verbatim on UpdatePost
  // ---------------------------------------------------------------------------
  it("R4-N9: removing a failed platform preserves already-published targetId verbatim and uses position-independent IDs for new targets", async () => {
    const mapped = mapDomainPostsViewToSamplePosts(
      {
        post_partial_1: {
          parts: [{ mediaIds: [], text: "Partial failure post" }],
          previewText: "Partial failure post",
          scheduledAt: null,
          status: "partialFailure",
          targets: [
            {
              platform: "x",
              socialAccountId: "sa_x_northstar",
              status: "failed",
              targetId: "tgt_failed_x_orig",
            },
            {
              platform: "linkedin",
              socialAccountId: "sa_li_northstar",
              status: "published",
              targetId: "tgt_published_li_keep_me",
            },
          ],
        },
      },
      [],
      "UTC",
    );

    const existingPost = mapped[0];
    assert.isDefined(existingPost);
    assert.strictEqual(
      existingPost.targetIdByKey?.["linkedin:sa_li_northstar"],
      "tgt_published_li_keep_me",
    );

    const capturedCalls: { readonly payloadJson: string; readonly tag: string }[] = [];
    const result = await withMockLiveFetch(
      async (_input, init) => {
        const reqs = await parseRpcRequests(init?.body);
        const lines = reqs.map((request) => {
          capturedCalls.push({ payloadJson: request.payloadJson, tag: request.tag });
          const decoded = decodeWirePostPayload(request.payloadJson);

          return JSON.stringify({
            _tag: "Exit",
            exit: {
              _tag: "Success",
              value: {
                commandId: "cmd_ok",
                commits: [{ stream: "post", version: 1 }],
                reply: request.tag.includes("CreatePost")
                  ? { postId: decoded.postId }
                  : { revision: 1 },
                stream: "post",
                version: 1,
              },
            },
            requestId: request.id,
          });
        });

        return new Response(`${lines.join("\n")}\n`, {
          headers: { "content-type": "application/ndjson" },
          status: 200,
        });
      },
      () =>
        savePostRpc({
          connections: buildSampleConnections(),
          editingPostId: existingPost.id,
          existingTargetIdByKey: existingPost.targetIdByKey,
          firstComment: "",
          instagramFormat: "feed",
          mediaIds: [],
          mode: "draft",
          // Removed failed "x" (formerly index 0) and added "bluesky"
          platforms: ["linkedin", "bluesky"],
          scheduledAt: null,
          text: "Partial failure post",
          threadFollowUp: "",
          tiktokMode: "directPost",
          timeZone: "UTC",
          workspaceId: "ws_n9",
          xOverrideText: "",
          xThreadFollowUpOverride: null,
        }),
    );

    assert.isTrue(result.ok);
    const updateCall = capturedCalls.find((call) => call.tag.includes("UpdatePost"));
    assert.isDefined(updateCall);
    const payload = decodeWirePostPayload(updateCall.payloadJson);

    assert.strictEqual(
      payload.targets.find((target) => target.platform === "linkedin")?.targetId,
      "tgt_published_li_keep_me",
    );
    assert.strictEqual(
      payload.targets.find((target) => target.platform === "bluesky")?.targetId,
      "tgt_bluesky_sa_bsky_northstar",
    );
  });

  // ---------------------------------------------------------------------------
  // R4-N10: Cleared firstComment & intentionally cleared "" altText do not resurrect from fallback
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N10: server-cleared firstComment stays empty across reload and intentionally cleared media altText does not fall back",
    () =>
      Effect.gen(function* () {
        const existingLocalPost: SamplePost = {
          altTextByMediaId: { med_img_03: "Old saved alt text" },
          dayOfWeek: "Mon",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "Old first comment cleared on another device",
          id: "post_cleared_1",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: ["med_img_03"],
          platforms: ["linkedin"],
          scheduledAt: null,
          scheduledAtLabel: "Draft",
          sortOrder: 1,
          status: "draft",
          text: "Synced copy",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Synced copy",
          xOverrideText: "",
        };

        // 1. Server returns LinkedIn target with cleared firstComment and cleared altTextByMediaId
        const mapped = mapDomainPostsViewToSamplePosts(
          {
            post_cleared_1: {
              parts: [{ mediaIds: ["med_img_03"], text: "Synced copy" }],
              previewText: "Synced copy",
              scheduledAt: null,
              status: "draft",
              targets: [{ platform: "linkedin", socialAccountId: "sa_li_1", targetId: "tgt_li_1" }],
            },
          },
          [existingLocalPost],
          "UTC",
        );

        assert.strictEqual(mapped[0]?.firstComment, "");
        assert.isUndefined(mapped[0]?.altTextByMediaId);

        const baseWs = makeEmptyWorkspaceRecord({ id: "ws_n10", name: "N10", slug: "n10" });
        const merged = mergeHydratedWorkspace(
          "usr_n10",
          { ...baseWs, posts: [existingLocalPost] },
          { ...baseWs, posts: mapped },
          ["posts"],
        );
        assert.strictEqual(merged.posts[0]?.firstComment, "");
        assert.isUndefined(merged.posts[0]?.altTextByMediaId);

        // 2. Clearing altText to "" in Media prevents falling back to the post's old altText on SavePost
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);
        const wsWithExistingPost: SampleWorkspace = {
          ...workspace,
          posts: [existingLocalPost],
        };

        const story = yield* Story.make(App, {
          route: AppRoute.PublishPost({
            params: { postId: "post_cleared_1", workspace: workspace.slug },
          }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish/post_cleared_1`)));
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
              workspaces: [wsWithExistingPost],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          // User intentionally clears alt text to "" in Media
          story.send(AppMessage.UpdatedMediaAltText({ altText: "", assetId: "med_img_03" }));
          story.send(AppMessage.SavedComposerPost({ status: "draft" }));

          // SavePostCommand must omit altTextByMediaId (NOT fall back to "Old saved alt text")!
          story.resolve(
            SavePostCommand.make({
              connections: [...wsWithExistingPost.connections],
              editingPostId: "post_cleared_1",
              firstComment: "Old first comment cleared on another device",
              instagramFormat: story.model.composerDraft.instagramFormat,
              mediaIds: ["med_img_03"],
              mode: "draft",
              platforms: ["linkedin"],
              scheduledAt: null,
              text: "Synced copy",
              threadFollowUp: "",
              tiktokMode: story.model.composerDraft.tiktokMode,
              timeZone: wsWithExistingPost.timezone,
              title: "Synced copy",
              workspaceId: wsWithExistingPost.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: "post_cleared_1" }, ok: true },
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
              workspaceId: wsWithExistingPost.id,
              workspaceName: wsWithExistingPost.name,
              workspaceSlug: wsWithExistingPost.slug,
            }),
            { error: null, failedSections: [], loadedSections: ["posts"], workspace: currentWs },
          );
        }, `/${workspace.slug}/publish/post_cleared_1`);
      }).pipe(Effect.scoped),
  );

  // ---------------------------------------------------------------------------
  // R4-N11: Unconfirmed posts omit Retry button in comfortable & compact densities
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N11: unconfirmed posts set canRetry false, hide Retry in both cards and rows densities, and display check-platform notice",
    () =>
      Effect.gen(function* () {
        const mapped = mapDomainPostsViewToSamplePosts(
          {
            post_unconfirmed_1: {
              parts: [{ mediaIds: [], text: "Timed out waiting for network receipt" }],
              previewText: "Timed out waiting for network receipt",
              scheduledAt: null,
              status: "unconfirmed",
              targets: [
                { platform: "linkedin", status: "unconfirmed" },
                {
                  permalink: "https://bsky.app/profile/peal/post/1",
                  platform: "bluesky",
                  status: "published",
                },
                { permalink: "javascript:0", platform: "x", status: "published" },
              ],
            },
          },
          [],
          "UTC",
        );

        const unconfirmedPost = mapped[0];
        assert.isDefined(unconfirmedPost);
        assert.strictEqual(unconfirmedPost.status, "failed");
        assert.isFalse(unconfirmedPost.canRetry);
        assert.deepStrictEqual(unconfirmedPost.liveLinks, [
          { platform: "bluesky", url: "https://bsky.app/profile/peal/post/1" },
        ]);
        assert.match(unconfirmedPost.failureReason ?? "", /^LinkedIn didn't confirm this post\./u);

        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        for (const density of ["cards", "rows"] as const) {
          const Probe = Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: `Unconfirmed_${density}_Probe`,
          }).make({
            init: ($) => $.set(null),
            update: { Noop: ($) => $.model },
            view: (h) =>
              publishView(h, {
                calendarRange: "week",
                composer: {
                  connections: workspace.connections,
                  draft: makeDefaultComposerDraft(workspace.connections),
                  mediaAssets: workspace.mediaAssets,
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
                  timeZone: workspace.timezone,
                  xLinkPostsBlockedOnCloud: true,
                },
                composerOpen: false,
                onBoostPost: () => ProbeMessage.Noop(),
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
                onOpenPost: () => ProbeMessage.Noop(),
                onRetryFailedPost: () => ProbeMessage.Noop(),
                onSelectCalendarRange: () => ProbeMessage.Noop(),
                onSelectViewMode: () => ProbeMessage.Noop(),
                onToggleRowMenu: () => ProbeMessage.Noop(),
                reviewBatchActions: {
                  onCopyLink: () => ProbeMessage.Noop(),
                  onOpenPost: () => ProbeMessage.Noop(),
                  onRetryDetail: () => ProbeMessage.Noop(),
                  onRevoke: () => ProbeMessage.Noop(),
                  onToggle: () => ProbeMessage.Noop(),
                },
                openRowMenuId: null,
                platformFilter: "all",
                posts: [unconfirmedPost],
                searchQuery: "",
                sort: "soonest",
                statusFilter: "all",
                timezone: workspace.timezone,
                viewMode: "list",
              }),
          });

          const { html } = yield* HtmlServer.renderToHtml(Probe, {});
          assert.notInclude(html, ">Retry<");
          assert.include(html, "Check there before you post it again");
        }
      }),
  );

  // ---------------------------------------------------------------------------
  // R4-N12: Offline failed action + failed rollback reload marks stale & reloads on next nav
  // ---------------------------------------------------------------------------
  it.effect(
    "R4-N12: shows Changes may not be saved when rollback hydration fails and reloads on subsequent navigation",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const sample = snapshot.workspaces[0];
        assert.isDefined(sample);
        const workspace = {
          ...sample,
          sections: { failed: [], loaded: ["members", "posts", "connections"] as const },
        };
        const postToDelete = workspace.posts[0];
        assert.isDefined(postToDelete);

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: workspace.slug }, search: {} }),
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
              twoFactorEnabled: false,
              userId: "usr_maya",
              workspaces: [workspace],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          // 1. Delete fails while offline
          story.send(AppMessage.DeletedPost({ postId: postToDelete.id }));
          story.resolve(
            CancelPostCommand.make({ postId: postToDelete.id, workspaceId: workspace.id }),
            {
              error: "Network offline",
              ok: false,
              status: 0,
            },
          );

          // 2. Rollback hydration also fails while offline
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              workspaceSlug: workspace.slug,
            }),
            {
              error: "Network offline",
              failedSections: ["members", "posts", "connections"],
              loadedSections: [],
              workspace: makeEmptyWorkspaceRecord({
                id: workspace.id,
                name: workspace.name,
                slug: workspace.slug,
              }),
            },
          );

          assert.isTrue(story.model.staleWorkspaceIds.includes(workspace.id));
          assert.deepEqual(
            workspaceToastsOf(story.model, activeWorkspaceOf(story.model.snapshot)).map(
              (toast) => toast.title,
            ),
            ["Changes may not be saved"],
          );
          // One failure, one toast: it takes over from the one about the delete.
          assert.isEmpty(story.model.toasts.filter(({ tone }) => tone === "danger"));
          assert.isFalse(
            story.model.toasts.some(
              (toast) => toast.description?.includes("Showing last synced state") === true,
            ),
          );

          // 3. Subsequent route navigation automatically triggers a fresh workspace hydration reload!
          story.send(
            AppMessage.ChangedRoute({
              route: AppRoute.Media({ params: { workspace: workspace.slug } }),
            }),
          );
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              workspaceSlug: workspace.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "posts", "connections"],
              workspace: { ...workspace, postsSynced: true, summaryOnly: false },
            },
          );

          assert.isFalse(story.model.staleWorkspaceIds.includes(workspace.id));
          assert.isTrue(
            story.model.snapshot.workspaces[0]?.posts.some(
              (post) => post.id === postToDelete.id,
            ) === true,
          );

          // 4. Online connectivity recovery also reloads a stale workspace automatically
          story.send(AppMessage.DeletedPost({ postId: postToDelete.id }));
          story.resolve(
            CancelPostCommand.make({ postId: postToDelete.id, workspaceId: workspace.id }),
            {
              error: "Network offline",
              ok: false,
              status: 0,
            },
          );
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              workspaceSlug: workspace.slug,
            }),
            {
              error: "Network offline",
              failedSections: ["posts"],
              loadedSections: [],
              workspace: makeEmptyWorkspaceRecord({
                id: workspace.id,
                name: workspace.name,
                slug: workspace.slug,
              }),
            },
          );
          assert.isTrue(story.model.staleWorkspaceIds.includes(workspace.id));

          story.send(AppMessage.ChangedConnectivity({ online: false }));
          story.send(AppMessage.ChangedConnectivity({ online: true }));
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              workspaceSlug: workspace.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "posts", "connections"],
              workspace: { ...workspace, postsSynced: true, summaryOnly: false },
            },
          );
          assert.isFalse(story.model.staleWorkspaceIds.includes(workspace.id));
        }, `/${workspace.slug}/publish`);
      }).pipe(Effect.scoped),
  );

  // ---------------------------------------------------------------------------
  // R2-F11: Previous UTC month's X usage rolls over to 0 in displayed entitlements
  // ---------------------------------------------------------------------------
  it("R2-F11: maps entitlements view from a previous UTC month to 0 displayed X usage", () => {
    const baseWs = makeEmptyWorkspaceRecord({ id: "ws_x", name: "X Usage", slug: "x-usage" });
    const dec2026Ms = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-22T03:00:00.000Z"));

    const rolledOver = applyEntitlementsViewData(
      baseWs,
      {
        billingEnabled: true,
        byoXAppConfigured: false,
        cancelAtPeriodEnd: false,
        hasPaymentMethod: true,
        tier: "pro",
        usageMonth: "2026-11",
        xBillingMode: "includedAllowance",
        xMonthSpendCents: 450,
        xMonthlyCapCents: 2000,
        xStandardPostsUsed: 185,
      },
      dec2026Ms,
    );
    assert.strictEqual(rolledOver.xPostsUsedThisMonth, 0);

    const sameMonth = applyEntitlementsViewData(
      baseWs,
      {
        billingEnabled: true,
        byoXAppConfigured: false,
        cancelAtPeriodEnd: false,
        hasPaymentMethod: true,
        tier: "pro",
        usageMonth: "2026-12",
        xBillingMode: "includedAllowance",
        xMonthSpendCents: 120,
        xMonthlyCapCents: 2000,
        xStandardPostsUsed: 42,
      },
      dec2026Ms,
    );
    assert.strictEqual(sameMonth.xPostsUsedThisMonth, 42);
  });

  // ---------------------------------------------------------------------------
  // OPUS-FINAL-POLISH #4 & #5: Public review timeZone decoding + X self-reply overrides
  // ---------------------------------------------------------------------------
  it.effect(
    "decodes real GET /api/public/review/:token timeZone and renders X self-reply modifications and removals even when main text matches",
    () =>
      Effect.gen(function* () {
        const fetched = yield* Effect.promise(() =>
          withMockLiveFetch(
            async () =>
              new Response(
                JSON.stringify({
                  expiresAtIso: "2026-12-31T00:00:00.000Z",
                  media: [],
                  posts: [
                    {
                      media: [],
                      contentDigest: "digest_1",
                      partCount: 2,
                      parts: [
                        { mediaIds: [], text: "Shipping our new scheduler today" },
                        { mediaIds: [], text: "Read docs at https://peal.social/docs" },
                      ],
                      postId: "post_x_reply_mod",
                      previewText: "Shipping our new scheduler today",
                      scheduledAt: "2026-12-24T20:00:00.000Z",
                      status: "inReview",
                      targetCount: 2,
                      targets: [
                        {
                          platform: "bluesky",
                          socialAccountId: "sa_bsky_1",
                          targetId: "tgt_bsky_1",
                        },
                        {
                          overrideParts: [
                            { mediaIds: [], text: "Shipping our new scheduler today" },
                            { mediaIds: [], text: "Docs link in bio" },
                          ],
                          platform: "x",
                          socialAccountId: "sa_x_1",
                          targetId: "tgt_x_1",
                        },
                      ],
                      timeZone: "America/New_York",
                    },
                    {
                      media: [],
                      contentDigest: "digest_2",
                      partCount: 2,
                      parts: [
                        { mediaIds: [], text: "Launch announcement copy" },
                        { mediaIds: [], text: "https://peal.social/changelog" },
                      ],
                      postId: "post_x_reply_removed",
                      previewText: "Launch announcement copy",
                      scheduledAt: "2026-12-25T15:00:00.000Z",
                      status: "inReview",
                      targetCount: 2,
                      targets: [
                        {
                          platform: "bluesky",
                          socialAccountId: "sa_bsky_1",
                          targetId: "tgt_bsky_2",
                        },
                        {
                          overrideParts: [{ mediaIds: [], text: "Launch announcement copy" }],
                          platform: "x",
                          socialAccountId: "sa_x_1",
                          targetId: "tgt_x_2",
                        },
                      ],
                      timeZone: "America/New_York",
                    },
                    {
                      media: [],
                      contentDigest: "digest_3",
                      partCount: 2,
                      parts: [
                        { mediaIds: [], text: "Whitespace second part copy" },
                        { mediaIds: [], text: "https://peal.social/guide" },
                      ],
                      postId: "post_x_reply_blank_part",
                      previewText: "Whitespace second part copy",
                      scheduledAt: null,
                      status: "inReview",
                      targetCount: 2,
                      targets: [
                        {
                          overrideParts: [
                            { mediaIds: [], text: "Whitespace second part copy" },
                            { mediaIds: [], text: "   " },
                          ],
                          platform: "x",
                          socialAccountId: "sa_x_1",
                          targetId: "tgt_x_3",
                        },
                      ],
                      timeZone: null,
                    },
                    {
                      media: [],
                      contentDigest: "digest_4",
                      partCount: 2,
                      parts: [
                        { mediaIds: [], text: "Identical copy everywhere" },
                        { mediaIds: [], text: "Identical reply everywhere" },
                      ],
                      postId: "post_x_identical",
                      previewText: "Identical copy everywhere",
                      scheduledAt: null,
                      status: "inReview",
                      targetCount: 1,
                      targets: [
                        {
                          overrideParts: [
                            { mediaIds: [], text: "Identical copy everywhere" },
                            { mediaIds: [], text: "Identical reply everywhere" },
                          ],
                          platform: "x",
                          socialAccountId: "sa_x_1",
                          targetId: "tgt_x_4",
                        },
                      ],
                      timeZone: null,
                    },
                  ],
                  reviewBatchId: "rvb_polish_tz_x",
                  title: "Holiday Launch Review",
                  workspaceId: "ws_polish",
                }),
                { headers: { "content-type": "application/json" }, status: 200 },
              ),
            () => fetchPublicReviewBatchRemote("tok_polish_review_12345"),
          ),
        );

        assert.isTrue(fetched.ok);
        if (!fetched.ok) {
          return;
        }

        const mapped = mapPublicReviewPayload("tok_polish_review_12345", fetched.data);
        const modPost = mapped.posts[0];
        const removedPost = mapped.posts[1];
        const blankPartPost = mapped.posts[2];
        const identicalPost = mapped.posts[3];
        assert.isDefined(modPost);
        assert.isDefined(removedPost);
        assert.isDefined(blankPartPost);
        assert.isDefined(identicalPost);

        // #4: Real server post.timeZone renders America/New_York, NOT UTC
        assert.include(modPost.scheduledAtLabel, "America/New_York");
        assert.notInclude(modPost.scheduledAtLabel, "UTC");

        // #5: Mapping preserves xReplyRemoved only when X override strips/empties self-reply
        assert.strictEqual(modPost.xThreadFollowUpOverride, "Docs link in bio");
        assert.isUndefined(modPost.xReplyRemoved);
        assert.isTrue(removedPost.xReplyRemoved);
        assert.isTrue(blankPartPost.xReplyRemoved);
        assert.isUndefined(identicalPost.xReplyRemoved);

        // Render modified & removed X self-reply posts in externalReviewView
        const makeSamplePost = (
          item: (typeof mapped.posts)[number],
          sortOrder: number,
        ): SamplePost => ({
          dayOfWeek: "Thu",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: item.firstComment ?? "",
          id: item.id,
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: item.parts?.[0]?.mediaIds ?? [],
          platforms: [...item.platforms],
          scheduledAt: item.scheduledAt ?? null,
          scheduledAtLabel: item.scheduledAtLabel,
          sortOrder,
          status: "inReview",
          text: item.text,
          threadFollowUp: item.parts?.[1]?.text ?? "",
          tiktokMode: "directPost",
          title: item.title,
          xOverrideText: item.xOverrideText ?? "",
          ...(item.xReplyRemoved === true ? { xReplyRemoved: true } : {}),
          ...(item.xThreadFollowUpOverride !== undefined
            ? { xThreadFollowUpOverride: item.xThreadFollowUpOverride }
            : {}),
        });

        const ModifiedAndRemovedProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ReviewXSelfReplyProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            externalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              postPartsById: {
                [modPost.id]: modPost.parts ?? [],
                [removedPost.id]: removedPost.parts ?? [],
              },
              posts: [makeSamplePost(modPost, 1), makeSamplePost(removedPost, 2)],
              reviewerName: "Dana Sterling",
              token: "tok_polish_review_12345",
              title: mapped.title,
            }),
        });

        const { html: diffHtml } = yield* HtmlServer.renderToHtml(ModifiedAndRemovedProbe, {});
        assert.include(diffHtml, "X override");
        assert.include(diffHtml, "Docs link in bio");
        assert.include(diffHtml, "Self-reply omitted on X");
        assert.include(diffHtml, "America/New_York");

        // Identical X main text + identical X self-reply MUST NOT render an X override box
        const IdenticalProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ReviewXIdenticalProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            externalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              postPartsById: { [identicalPost.id]: identicalPost.parts ?? [] },
              posts: [makeSamplePost(identicalPost, 1)],
              reviewerName: "Dana Sterling",
              token: "tok_polish_review_12345",
              title: mapped.title,
            }),
        });

        const { html: identicalHtml } = yield* HtmlServer.renderToHtml(IdenticalProbe, {});
        assert.notInclude(identicalHtml, "X override");
        assert.notInclude(identicalHtml, "Self-reply omitted on X");

        // Also verify full App standalone review route passes xReplyRemoved through mapPublicReviewPost
        yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
            const mockLocation = {
              assign: () => undefined,
              href: "https://app.peal.example/review/tok_polish_review_12345",
              origin: "https://app.peal.example",
              pathname: "/review/tok_polish_review_12345",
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
              const reviewScene = yield* HtmlScene.make(App, {
                route: AppRoute.Review({ params: { token: "tok_polish_review_12345" } }),
              }).pipe(Effect.provide(makeTestAppLayer("/review/tok_polish_review_12345")));
              reviewScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
              reviewScene.resolve(
                LoadPublicReviewCommand.make({ token: "tok_polish_review_12345" }),
                {
                  data: fetched.data,
                  ok: true,
                },
              );
              reviewScene.expect(Locator.text("Docs link in bio")).toExist();
              reviewScene.expect(Locator.text("Self-reply omitted on X")).toExist();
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

  // ---------------------------------------------------------------------------
  // PR C: Show every X thread part, override-only media, and omitted reply count in client review
  // ---------------------------------------------------------------------------
  it.effect(
    "PR C: renders every X thread part (3+ parts), override-only media, omitted self-reply count, and hides identical 3-part threads",
    () =>
      Effect.gen(function* () {
        const batchPayload = {
          expiresAtIso: "2026-12-30T00:00:00.000Z",
          posts: [
            {
              media: [
                {
                  altText: "Shared cover image",
                  contentType: "image/png",
                  dimensions: "1200×675",
                  fileName: "shared-cover.png",
                  id: "med_shared_0",
                  publicUrl: "https://cdn.peal.example/shared-cover.png",
                },
                {
                  altText: "X thread chart",
                  contentType: "image/png",
                  dimensions: "1600×900",
                  fileName: "x-override-chart.png",
                  id: "med_x_only_3",
                  publicUrl: "https://cdn.peal.example/x-override-chart.png",
                },
              ],
              contentDigest: "digest_5",
              partCount: 3,
              parts: [
                { mediaIds: ["med_shared_0"], text: "Thread intro shared across platforms" },
                { mediaIds: [], text: "Second part shared across platforms" },
                { mediaIds: [], text: "Third part original shared copy" },
              ],
              postId: "post_x_four_parts",
              previewText: "Thread intro shared across platforms",
              scheduledAt: "2026-12-26T16:00:00.000Z",
              status: "inReview",
              targetCount: 2,
              targets: [
                {
                  platform: "bluesky",
                  socialAccountId: "sa_bsky_1",
                  targetId: "tgt_bsky_c1",
                },
                {
                  overrideParts: [
                    { mediaIds: ["med_shared_0"], text: "Thread intro shared across platforms" },
                    { mediaIds: [], text: "Second part shared across platforms" },
                    { mediaIds: [], text: "Third part tailored specifically for X" },
                    { mediaIds: ["med_x_only_3"], text: "Fourth extra X-only closing reply" },
                  ],
                  platform: "x",
                  socialAccountId: "sa_x_1",
                  targetId: "tgt_x_c1",
                },
              ],
              timeZone: "America/New_York",
            },
            {
              media: [
                {
                  altText: "Identical attachment",
                  contentType: "image/png",
                  dimensions: "1080×1080",
                  fileName: "identical-card.png",
                  id: "med_ident_1",
                  publicUrl: "https://cdn.peal.example/identical-card.png",
                },
              ],
              contentDigest: "digest_6",
              partCount: 3,
              parts: [
                { mediaIds: ["med_ident_1"], text: "Same part one" },
                { mediaIds: [], text: "Same part two" },
                { mediaIds: [], text: "Same part three" },
              ],
              postId: "post_x_identical_three",
              previewText: "Same part one",
              scheduledAt: null,
              status: "inReview",
              targetCount: 1,
              targets: [
                {
                  overrideParts: [
                    { mediaIds: ["med_ident_1"], text: "Same part one" },
                    { mediaIds: [], text: "Same part two" },
                    { mediaIds: [], text: "Same part three" },
                  ],
                  platform: "x",
                  socialAccountId: "sa_x_1",
                  targetId: "tgt_x_c2",
                },
              ],
              timeZone: null,
            },
            {
              media: [],
              contentDigest: "digest_7",
              partCount: 3,
              parts: [
                { mediaIds: [], text: "Shortened thread headline" },
                { mediaIds: [], text: "Shared reply two" },
                { mediaIds: [], text: "Shared reply three" },
              ],
              postId: "post_x_two_omitted",
              previewText: "Shortened thread headline",
              scheduledAt: null,
              status: "inReview",
              targetCount: 2,
              targets: [
                {
                  platform: "threads",
                  socialAccountId: "sa_threads_1",
                  targetId: "tgt_threads_c3",
                },
                {
                  overrideParts: [
                    { mediaIds: [], text: "Shortened thread headline" },
                    { mediaIds: [], text: "   " },
                  ],
                  platform: "x",
                  socialAccountId: "sa_x_1",
                  targetId: "tgt_x_c3",
                },
              ],
              timeZone: null,
            },
            {
              media: [
                {
                  altText: "Shared product shot",
                  contentType: "image/png",
                  dimensions: "1200×800",
                  fileName: "shared-shot.png",
                  id: "med_swap_shared",
                  publicUrl: "https://cdn.peal.example/shared-shot.png",
                },
                {
                  altText: "X crop shot",
                  contentType: "image/png",
                  dimensions: "1600×900",
                  fileName: "x-crop-shot.png",
                  id: "med_swap_x",
                  publicUrl: "https://cdn.peal.example/x-crop-shot.png",
                },
              ],
              contentDigest: "digest_8",
              partCount: 2,
              parts: [
                { mediaIds: ["med_swap_shared"], text: "Same caption with swapped X media" },
                { mediaIds: [], text: "Shared follow-up" },
              ],
              postId: "post_x_media_only_override",
              previewText: "Same caption with swapped X media",
              scheduledAt: null,
              status: "inReview",
              targetCount: 1,
              targets: [
                {
                  overrideParts: [
                    { mediaIds: ["med_swap_x"], text: "Same caption with swapped X media" },
                    { mediaIds: [], text: "Shared follow-up" },
                    { mediaIds: ["med_swap_x"], text: "" },
                  ],
                  platform: "x",
                  socialAccountId: "sa_x_1",
                  targetId: "tgt_x_c4",
                },
              ],
              timeZone: null,
            },
            {
              media: [],
              contentDigest: "digest_9",
              partCount: 1,
              parts: [{ mediaIds: [], text: "LinkedIn only post without X override" }],
              postId: "post_no_x_override",
              previewText: "LinkedIn only post without X override",
              scheduledAt: null,
              status: "inReview",
              targetCount: 1,
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: "sa_li_1",
                  targetId: "tgt_li_c5",
                },
              ],
              timeZone: null,
            },
          ],
          reviewBatchId: "rvb_x_thread_parts",
          title: "X Thread Parts Review",
          workspaceId: "ws_x_parts",
        };

        const fetched = yield* Effect.promise(() =>
          withMockLiveFetch(
            async () =>
              new Response(JSON.stringify(batchPayload), {
                headers: { "content-type": "application/json" },
                status: 200,
              }),
            () => fetchPublicReviewBatchRemote("tok_x_thread_parts_12345"),
          ),
        );

        assert.isTrue(fetched.ok);
        if (!fetched.ok) {
          return;
        }

        const mapped = mapPublicReviewPayload("tok_x_thread_parts_12345", fetched.data);
        const fourPartsPost = mapped.posts[0];
        const identicalThreePost = mapped.posts[1];
        const twoOmittedPost = mapped.posts[2];
        const mediaSwapPost = mapped.posts[3];
        const noXPost = mapped.posts[4];
        assert.isDefined(fourPartsPost);
        assert.isDefined(identicalThreePost);
        assert.isDefined(twoOmittedPost);
        assert.isDefined(mediaSwapPost);
        assert.isDefined(noXPost);

        assert.strictEqual(fourPartsPost.xOverrideParts?.length, 4);
        assert.deepStrictEqual(fourPartsPost.xOverrideParts?.[3], {
          mediaIds: ["med_x_only_3"],
          text: "Fourth extra X-only closing reply",
        });
        assert.isUndefined(noXPost.xOverrideParts);

        const toSamplePost = (
          item: (typeof mapped.posts)[number],
          sortOrder: number,
        ): SamplePost => ({
          dayOfWeek: "Sat",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: item.firstComment ?? "",
          id: item.id,
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: item.parts?.[0]?.mediaIds ?? [],
          platforms: [...item.platforms],
          scheduledAt: item.scheduledAt ?? null,
          scheduledAtLabel: item.scheduledAtLabel,
          sortOrder,
          status: "inReview",
          text: item.text,
          threadFollowUp: item.parts?.[1]?.text ?? "",
          tiktokMode: "directPost",
          title: item.title,
          xOverrideText: item.xOverrideText ?? "",
          ...(item.xReplyRemoved === true ? { xReplyRemoved: true } : {}),
          ...(item.xThreadFollowUpOverride !== undefined
            ? { xThreadFollowUpOverride: item.xThreadFollowUpOverride }
            : {}),
        });

        const renderSinglePostHtml = (item: (typeof mapped.posts)[number]) => {
          const Probe = Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: `ReviewXPartsProbe_${item.id}`,
          }).make({
            init: ($) => $.set(null),
            update: { Noop: ($) => $.model },
            view: (h) =>
              externalReviewView(h, {
                commentDrafts: {},
                decisions: [],
                onChangeComment: () => ProbeMessage.Noop(),
                onChangeReviewerName: () => ProbeMessage.Noop(),
                onRecordDecision: () => ProbeMessage.Noop(),
                postMediaById: { [item.id]: item.media ?? [] },
                postPartsById: { [item.id]: item.parts ?? [] },
                ...(item.xOverrideParts !== undefined
                  ? { postXPartsById: { [item.id]: item.xOverrideParts } }
                  : {}),
                posts: [toSamplePost(item, 1)],
                reviewerName: "Dana Sterling",
                token: "tok_x_thread_parts_12345",
                title: mapped.title,
              }),
          });

          return HtmlServer.renderToHtml(Probe, {});
        };

        // 1. Parts 0 & 1 equal while parts 2 & 3 differ / are extra: all 4 parts + override-only media render
        const { html: fourPartsHtml } = yield* renderSinglePostHtml(fourPartsPost);
        assert.include(fourPartsHtml, "X override");
        assert.include(fourPartsHtml, "Third part tailored specifically for X");
        assert.include(fourPartsHtml, "Fourth extra X-only closing reply");
        assert.include(fourPartsHtml, 'src="https://cdn.peal.example/x-override-chart.png"');
        assert.notInclude(fourPartsHtml, "omitted on X");
        assert.notInclude(fourPartsHtml, "Media omitted on X");
        // Shared media on part 0 is identical to shared[0], so it is not duplicated in the X override box
        assert.strictEqual(
          fourPartsHtml.split('src="https://cdn.peal.example/shared-cover.png"').length - 1,
          1,
        );

        // 2. Identical 3-part threads hide the X override box
        const { html: identicalThreeHtml } = yield* renderSinglePostHtml(identicalThreePost);
        assert.notInclude(identicalThreeHtml, "X override");
        assert.notInclude(identicalThreeHtml, "omitted on X");

        // 3. 1-part override of a 3-part post shows "2 self-replies omitted on X"
        const { html: twoOmittedHtml } = yield* renderSinglePostHtml(twoOmittedPost);
        assert.include(twoOmittedHtml, "X override");
        assert.include(twoOmittedHtml, "2 self-replies omitted on X");

        // 4. Media attached/swapped only on X override (including media-only part with empty text) renders
        const { html: mediaSwapHtml } = yield* renderSinglePostHtml(mediaSwapPost);
        assert.include(mediaSwapHtml, "X override");
        assert.include(mediaSwapHtml, 'src="https://cdn.peal.example/x-crop-shot.png"');
        assert.notInclude(mediaSwapHtml, "Media omitted on X");
        assert.strictEqual(
          mediaSwapHtml.split('src="https://cdn.peal.example/x-crop-shot.png"').length - 1,
          2,
        );

        // 5. Dropping shared media on X shows "Media omitted on X" even when text matches
        const MediaDroppedProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ReviewXMediaDroppedProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            externalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              postMediaById: {
                post_x_media_dropped: [
                  {
                    altText: "Shared hero graphic",
                    contentType: "image/png",
                    dimensions: "1200×675",
                    fileName: "shared-hero.png",
                    id: "med_shared_drop",
                    publicUrl: "https://cdn.peal.example/shared-hero.png",
                  },
                ],
              },
              postPartsById: {
                post_x_media_dropped: [
                  { mediaIds: ["med_shared_drop"], text: "Same headline without media on X" },
                ],
              },
              postXPartsById: {
                post_x_media_dropped: [{ mediaIds: [], text: "Same headline without media on X" }],
              },
              posts: [
                {
                  ...toSamplePost(noXPost, 1),
                  id: "post_x_media_dropped",
                  mediaIds: ["med_shared_drop"],
                  platforms: ["x", "linkedin"],
                  text: "Same headline without media on X",
                },
              ],
              reviewerName: "Dana Sterling",
              token: "tok_x_thread_parts_12345",
              title: mapped.title,
            }),
        });

        const { html: mediaDroppedHtml } = yield* HtmlServer.renderToHtml(MediaDroppedProbe, {});
        assert.include(mediaDroppedHtml, "X override");
        assert.include(mediaDroppedHtml, "Media omitted on X");

        // 6. Fully blank X override on a 1-part post shows "Post content omitted on X" (not "Self-reply omitted on X")
        const FullyBlankOverrideProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ReviewXFullyBlankProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            externalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              postPartsById: {
                post_x_blank: [{ mediaIds: [], text: "Shared single-part announcement" }],
              },
              postXPartsById: {
                post_x_blank: [{ mediaIds: [], text: "   " }],
              },
              posts: [
                {
                  ...toSamplePost(noXPost, 1),
                  id: "post_x_blank",
                  platforms: ["x", "linkedin"],
                  text: "Shared single-part announcement",
                },
              ],
              reviewerName: "Dana Sterling",
              token: "tok_x_thread_parts_12345",
              title: mapped.title,
            }),
        });

        const { html: fullyBlankHtml } = yield* HtmlServer.renderToHtml(
          FullyBlankOverrideProbe,
          {},
        );
        assert.include(fullyBlankHtml, "X override");
        assert.include(fullyBlankHtml, "Post content omitted on X");
        assert.notInclude(fullyBlankHtml, "Self-reply omitted on X");

        // 7. Composer fallback (no postXPartsById) preserves shared[2+], and workspaceMediaById resolves override media when postMediaById is absent
        const ComposerFallbackProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ReviewXComposerFallbackProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            externalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              mediaAssets: [
                {
                  altText: "Workspace fallback chart",
                  byteSize: 245_760,
                  contentType: "image/png",
                  dimensions: "1600×900",
                  durationLabel: null,
                  filename: "ws-fallback-chart.png",
                  id: "med_ws_fallback",
                  publicUrl: "https://cdn.peal.example/ws-fallback-chart.png",
                  zeroRecompression: true,
                },
              ],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              postPartsById: {
                post_composer_fb: [
                  { mediaIds: [], text: "Shared lead" },
                  { mediaIds: [], text: "Shared second" },
                  { mediaIds: [], text: "Shared third preserved" },
                ],
                post_ws_media_fb: [{ mediaIds: [], text: "Shared text without media" }],
              },
              postXPartsById: {
                post_ws_media_fb: [
                  { mediaIds: ["med_ws_fallback"], text: "Shared text without media" },
                ],
              },
              posts: [
                {
                  ...toSamplePost(noXPost, 1),
                  id: "post_composer_fb",
                  platforms: ["x", "linkedin"],
                  text: "Shared lead",
                  threadFollowUp: "Shared second",
                  xOverrideText: "Short X lead",
                  xThreadFollowUpOverride: "Custom X second",
                },
                {
                  ...toSamplePost(noXPost, 2),
                  id: "post_ws_media_fb",
                  platforms: ["x", "linkedin"],
                  text: "Shared text without media",
                },
              ],
              reviewerName: "Dana Sterling",
              token: "tok_x_thread_parts_12345",
              title: mapped.title,
            }),
        });

        const { html: composerFallbackHtml } = yield* HtmlServer.renderToHtml(
          ComposerFallbackProbe,
          {},
        );
        assert.include(composerFallbackHtml, "X override");
        assert.include(composerFallbackHtml, "Short X lead");
        assert.include(composerFallbackHtml, "Custom X second");
        assert.include(composerFallbackHtml, "Shared third preserved");
        assert.include(
          composerFallbackHtml,
          'src="https://cdn.peal.example/ws-fallback-chart.png"',
        );
        assert.include(composerFallbackHtml, "ws-fallback-chart.png");

        // 8. Full /review/:token route wiring through buildPublicReviewLookups
        yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
            const mockLocation = {
              assign: () => undefined,
              href: "https://app.peal.example/review/tok_x_thread_parts_12345",
              origin: "https://app.peal.example",
              pathname: "/review/tok_x_thread_parts_12345",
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
              const reviewScene = yield* HtmlScene.make(App, {
                route: AppRoute.Review({ params: { token: "tok_x_thread_parts_12345" } }),
              }).pipe(Effect.provide(makeTestAppLayer("/review/tok_x_thread_parts_12345")));
              reviewScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
              reviewScene.resolve(
                LoadPublicReviewCommand.make({ token: "tok_x_thread_parts_12345" }),
                {
                  data: fetched.data,
                  ok: true,
                },
              );
              reviewScene.expect(Locator.text("Third part tailored specifically for X")).toExist();
              reviewScene.expect(Locator.text("Fourth extra X-only closing reply")).toExist();
              reviewScene.expect(Locator.text("x-override-chart.png")).toExist();
              reviewScene.expect(Locator.text("2 self-replies omitted on X")).toExist();
              reviewScene.expect(Locator.text("x-crop-shot.png")).toExist();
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

  // ---------------------------------------------------------------------------
  // OPUS-FINAL-POLISH #6: Partial UpdateAccountProfile failure preserves saved name
  // ---------------------------------------------------------------------------
  it.effect(
    "preserves newly saved account name when UpdateAccountProfileCommand succeeds on name but fails on email change",
    () =>
      Effect.gen(function* () {
        // 1. Verify runUpdateAccountProfile returns accurate nameSaved flags across outcomes
        const partialResult = yield* Effect.promise(() =>
          withMockLiveFetch(
            async (input) => {
              const url = urlOfFetchInput(input);
              if (url.endsWith("/api/auth/update-user")) {
                return new Response(JSON.stringify({ status: true }), {
                  headers: { "content-type": "application/json" },
                  status: 200,
                });
              }
              if (url.endsWith("/api/auth/change-email")) {
                return new Response(JSON.stringify({ message: "Email already in use" }), {
                  headers: { "content-type": "application/json" },
                  status: 400,
                });
              }
              return new Response(JSON.stringify({}), { status: 404 });
            },
            () =>
              runUpdateAccountProfile({
                emailChanged: true,
                name: "Maya Saved",
                newEmail: "taken@northstar.example",
              }),
          ),
        );
        assert.isFalse(partialResult.ok);
        assert.isTrue(partialResult.nameSaved);
        assert.include(partialResult.error ?? "", "Email already in use");

        const nameFailedResult = yield* Effect.promise(() =>
          withMockLiveFetch(
            async () =>
              new Response(JSON.stringify({ message: "Name update failed" }), {
                headers: { "content-type": "application/json" },
                status: 500,
              }),
            () =>
              runUpdateAccountProfile({
                emailChanged: true,
                name: "Maya Rejected",
                newEmail: "other@northstar.example",
              }),
          ),
        );
        assert.isFalse(nameFailedResult.ok);
        assert.isFalse(nameFailedResult.nameSaved);

        const bothSucceededResult = yield* Effect.promise(() =>
          withMockLiveFetch(
            async () =>
              new Response(JSON.stringify({ status: true }), {
                headers: { "content-type": "application/json" },
                status: 200,
              }),
            () =>
              runUpdateAccountProfile({
                emailChanged: true,
                name: "Maya Complete",
                newEmail: "fresh@northstar.example",
              }),
          ),
        );
        assert.isTrue(bothSucceededResult.ok);
        assert.isTrue(bothSucceededResult.nameSaved);
        assert.isNull(bothSucceededResult.error);

        // 2. Verify App state rollback preserves saved name & acctNameDraft while reverting only email
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.AccountSettingsSecurity(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/security")));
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
              sessions: [...snapshot.account.sessions],
              twoFactorEnabled: true,
              userId: "usr_maya",
              workspaces: [workspace],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.send(AppMessage.ChangedAccountNameDraft({ name: "Maya Saved" }));
          story.send(AppMessage.ChangedAccountEmailDraft({ email: "taken@northstar.example" }));
          story.send(AppMessage.SavedAccountIdentity());

          story.resolve(
            UpdateAccountProfileCommand.make({
              emailChanged: true,
              name: "Maya Saved",
              newEmail: "taken@northstar.example",
            }),
            { error: "Email already in use", nameSaved: true, ok: false },
          );

          assert.strictEqual(story.model.snapshot.account.name, "Maya Saved");
          assert.strictEqual(story.model.acctNameDraft, "Maya Saved");
          assert.strictEqual(story.model.snapshot.account.email, "maya@northstar.example");
          assert.strictEqual(story.model.acctEmailDraft, "maya@northstar.example");
          assert.isTrue(
            story.model.toasts.some(
              (toast) => toast.tone === "danger" && toast.description === "Email already in use",
            ),
          );
        }, "/account/security");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hydrates WorkspaceQueueSlots and WorkspaceWebhooks from RPC, preserves session secrets, silences Forbidden webhook reads, and sends ChangeQueueSlots deltas",
    () =>
      Effect.gen(function* () {
        const baseWs = makeEmptyWorkspaceRecord({
          id: "ws_wh_q_1",
          name: "Northstar",
          slug: "northstar",
        });

        // 1. Mocked RPC hydration formats LocalTime { hour: 9, minute: 5 } -> "09:05" and loads webhooks
        const hydrated = yield* Effect.promise(() =>
          withMockLiveFetch(
            async (input, init) => {
              const url = urlOfFetchInput(input);
              if (url.includes("/rpc")) {
                const reqs = await parseRpcRequests(init?.body);
                const lines = reqs.map((request) => {
                  if (request.tag.includes("WorkspaceQueueSlots")) {
                    return JSON.stringify({
                      _tag: "Exit",
                      exit: {
                        _tag: "Success",
                        value: {
                          slots: [
                            { dayOfWeek: 1, time: { hour: 9, minute: 5 } },
                            { dayOfWeek: 1, time: { hour: 14, minute: 30 } },
                          ],
                          timeZone: "Europe/Paris",
                        },
                      },
                      requestId: request.id,
                    });
                  }
                  if (request.tag.includes("WorkspaceWebhooks")) {
                    return JSON.stringify({
                      _tag: "Exit",
                      exit: {
                        _tag: "Success",
                        value: {
                          endpoints: {
                            wh_new: {
                              createdAt: "2026-12-20T12:00:00.000Z",
                              events: ["post.published"],
                              url: "https://hooks.new.example/peal",
                            },
                            wh_old: {
                              createdAt: "2026-12-19T12:00:00.000Z",
                              events: ["post.failed"],
                              url: "https://hooks.old.example/peal",
                            },
                          },
                        },
                      },
                      requestId: request.id,
                    });
                  }
                  if (request.tag.includes("WorkspaceMembers")) {
                    return JSON.stringify({
                      _tag: "Exit",
                      exit: {
                        _tag: "Success",
                        value: {
                          erased: false,
                          invitations: {},
                          members: { usr_maya: "owner" },
                          name: "Northstar",
                          slug: "northstar",
                          timeZone: "Europe/Paris",
                        },
                      },
                      requestId: request.id,
                    });
                  }

                  return JSON.stringify({
                    _tag: "Exit",
                    exit: { _tag: "Success", value: null },
                    requestId: request.id,
                  });
                });

                return new Response(`${lines.join("\n")}\n`, {
                  headers: { "content-type": "application/ndjson" },
                  status: 200,
                });
              }

              return new Response(JSON.stringify({}), { status: 404 });
            },
            () =>
              hydrateLiveWorkspaceDetailed("ws_wh_q_1", baseWs, {
                email: "maya@northstar.example",
                id: "usr_maya",
                name: "Maya Chen",
                twoFactorEnabled: true,
              }),
          ),
        );

        assert.isNull(hydrated.error);
        assert.include(hydrated.loadedSections, "queueSlots");
        assert.include(hydrated.loadedSections, "webhooks");
        assert.deepStrictEqual(hydrated.workspace.queueSlots, [
          { dayOfWeek: 1, time: "09:05" },
          { dayOfWeek: 1, time: "14:30" },
        ]);
        assert.isTrue(hydrated.workspace.queueSlotsSynced);
        assert.isTrue(hydrated.workspace.webhooksSynced);
        assert.deepStrictEqual(
          hydrated.workspace.webhooks.map((hook) => hook.id),
          ["wh_new", "wh_old"],
        );
        assert.strictEqual(hydrated.workspace.webhooks[0]?.lastDeliveryStatus, "");
        assert.strictEqual(hydrated.workspace.webhooks[0]?.signingSecret, "");

        // 2. Session signingSecret and lastDeliveryStatus survive rehydration; empty server list clears stale list
        const withSessionSecret: SampleWorkspace = {
          ...hydrated.workspace,
          webhooks: [
            {
              active: true,
              events: ["post.published"],
              id: "wh_new",
              lastDeliveryStatus: "200 OK (28ms)",
              signingSecret: "whsec_synthetic_session_keep_1234",
              url: "https://hooks.new.example/peal",
            },
          ],
        };
        const mergedKeepSecret = mergeHydratedWorkspace(
          "usr_maya",
          withSessionSecret,
          hydrated.workspace,
          hydrated.loadedSections,
        );
        assert.strictEqual(
          mergedKeepSecret.webhooks[0]?.signingSecret,
          "whsec_synthetic_session_keep_1234",
        );
        assert.strictEqual(mergedKeepSecret.webhooks[0]?.lastDeliveryStatus, "200 OK (28ms)");

        const mergedWithoutWebhooks = mergeHydratedWorkspace(
          "usr_maya",
          withSessionSecret,
          baseWs,
          ["members"],
        );
        assert.strictEqual(mergedWithoutWebhooks.webhooks.length, 1);
        assert.strictEqual(mergedWithoutWebhooks.webhooks[0]?.id, "wh_new");

        const mergedEmptyFromServer = mergeHydratedWorkspace(
          "usr_maya",
          withSessionSecret,
          { ...baseWs, webhooks: [], webhooksSynced: true },
          ["webhooks"],
        );
        assert.strictEqual(mergedEmptyFromServer.webhooks.length, 0);
        assert.isTrue(mergedEmptyFromServer.webhooksSynced);

        // 3. Forbidden WorkspaceWebhooks read (editor/approver) is quiet: no error, no toast, other sections loaded
        const editorHydrated = yield* Effect.promise(() =>
          withMockLiveFetch(
            async (input, init) => {
              const url = urlOfFetchInput(input);
              if (url.includes("/rpc")) {
                const reqs = await parseRpcRequests(init?.body);
                const lines = reqs.map((request) => {
                  if (request.tag.includes("WorkspaceWebhooks")) {
                    return JSON.stringify({
                      _tag: "Exit",
                      exit: {
                        _tag: "Failure",
                        cause: [
                          { _tag: "Fail", error: { _tag: "Forbidden", reason: "Owner only" } },
                        ],
                      },
                      requestId: request.id,
                    });
                  }
                  if (request.tag.includes("WorkspaceMembers")) {
                    return JSON.stringify({
                      _tag: "Exit",
                      exit: {
                        _tag: "Success",
                        value: {
                          erased: false,
                          invitations: {},
                          members: { usr_editor: "editor" },
                          name: "Northstar",
                          slug: "northstar",
                          timeZone: "UTC",
                        },
                      },
                      requestId: request.id,
                    });
                  }

                  return JSON.stringify({
                    _tag: "Exit",
                    exit: { _tag: "Success", value: null },
                    requestId: request.id,
                  });
                });

                return new Response(`${lines.join("\n")}\n`, {
                  headers: { "content-type": "application/ndjson" },
                  status: 200,
                });
              }

              return new Response(JSON.stringify({}), { status: 404 });
            },
            () =>
              hydrateLiveWorkspaceDetailed("ws_wh_q_1", baseWs, {
                email: "editor@northstar.example",
                id: "usr_editor",
                name: "Alex Editor",
                twoFactorEnabled: false,
              }),
          ),
        );

        assert.isNull(editorHydrated.error);
        assert.include(editorHydrated.failedSections, "webhooks");
        assert.include(editorHydrated.loadedSections, "members");
        assert.include(editorHydrated.loadedSections, "queueSlots");
        assert.isUndefined(editorHydrated.workspace.webhooksSynced);

        // The editor's role explains it, so the page doesn't blame the connection.
        assert.strictEqual(
          restrictedSectionStatus(editorHydrated.workspace, {
            capability: "webhooks:manage",
            section: "webhooks",
            userId: "usr_editor",
          }),
          "forbidden",
        );

        // Render developerWebhooksSettingsView: an empty lastDeliveryStatus omits the status line
        const SyncedProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "WebhooksSyncedProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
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
              openRowMenuId: null,
              workspace: hydrated.workspace,
            }),
        });
        const { html: syncedHtml } = yield* HtmlServer.renderToHtml(SyncedProbe, {});
        assert.include(syncedHtml, "https://hooks.new.example/peal");
        // Empty lastDeliveryStatus must not render an empty status paragraph
        assert.isFalse(/<p[^>]*><\/p>/u.test(syncedHtml));

        // 4. Adding/removing a queue slot in live mode dispatches ChangeQueueSlotsCommand with only the delta
        // and quiet Forbidden webhook hydration shows no error toast in App
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "editor@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Alex Editor",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [...snapshot.account.sessions],
              twoFactorEnabled: false,
              userId: "usr_editor",
              workspaces: [
                {
                  ...workspace,
                  queueSlots: [{ dayOfWeek: 1, time: "09:00" }],
                  queueSlotsSynced: true,
                },
              ],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.send(
            AppMessage.WorkspaceHydratedRemote({
              error: editorHydrated.error,
              failedSections: [...editorHydrated.failedSections],
              hydrationSeq: story.model.workspaceHydrationSeq[workspace.id] ?? 0,
              loadedSections: [...editorHydrated.loadedSections],
              syncDrafts: false,
              workspace: {
                ...workspace,
                queueSlots: [{ dayOfWeek: 1, time: "09:00" }],
                queueSlotsSynced: true,
              },
            }),
          );
          assert.isEmpty(workspaceToastsOf(story.model, activeWorkspaceOf(story.model.snapshot)));

          const hydrateArgs = {
            billingEnabled: false,
            userEmail: "editor@northstar.example",
            userId: "usr_editor",
            userName: "Alex Editor",
            userTwoFactorEnabled: false,
            workspaceId: workspace.id,
            workspaceName: workspace.name,
            workspaceSlug: workspace.slug,
          };

          story.send(AppMessage.ChangedQueueSlotDay({ dayOfWeek: 3 }));
          story.send(AppMessage.ChangedQueueSlotTime({ time: "14:30" }));
          story.send(AppMessage.AddedQueueSlot());
          story.resolve(
            ChangeQueueSlotsCommand.make({
              add: [{ dayOfWeek: 3, time: "14:30" }],
              remove: [],
              timeZone: workspace.timezone,
              workspaceId: workspace.id,
            }),
            { data: undefined, ok: true },
          );
          story.resolve(HydrateWorkspaceCommand.make(hydrateArgs), {
            error: null,
            failedSections: ["webhooks"],
            loadedSections: ["members", "queueSlots"],
            workspace: {
              ...workspace,
              queueSlots: [
                { dayOfWeek: 1, time: "09:00" },
                { dayOfWeek: 3, time: "14:30" },
              ],
              queueSlotsSynced: true,
            },
          });
          assert.deepStrictEqual(story.model.snapshot.workspaces[0]?.queueSlots, [
            { dayOfWeek: 1, time: "09:00" },
            { dayOfWeek: 3, time: "14:30" },
          ]);

          story.send(AppMessage.RemovedQueueSlot({ dayOfWeek: 1, time: "09:00" }));
          story.resolve(
            ChangeQueueSlotsCommand.make({
              add: [],
              remove: [{ dayOfWeek: 1, time: "09:00" }],
              timeZone: workspace.timezone,
              workspaceId: workspace.id,
            }),
            { data: undefined, ok: true },
          );
          story.resolve(HydrateWorkspaceCommand.make(hydrateArgs), {
            error: null,
            failedSections: ["webhooks"],
            loadedSections: ["members", "queueSlots"],
            workspace: {
              ...workspace,
              queueSlots: [{ dayOfWeek: 3, time: "14:30" }],
              queueSlotsSynced: true,
            },
          });
          assert.deepStrictEqual(story.model.snapshot.workspaces[0]?.queueSlots, [
            { dayOfWeek: 3, time: "14:30" },
          ]);
        }, `/${workspace.slug}/publish`);
      }).pipe(Effect.scoped),
  );

  it("serializes ChangeQueueSlots LocalTime and sends consistency: strong across ChangeQueueSlots and webhook RPCs", async () => {
    const capturedCalls: { readonly payloadJson: string; readonly tag: string }[] = [];

    const WireConsistencySchema = Schema.fromJsonString(
      Schema.Struct({
        consistency: Schema.optional(Schema.String),
        input: Schema.optional(Schema.Unknown),
        options: Schema.optional(
          Schema.Struct({
            consistency: Schema.optional(Schema.String),
          }),
        ),
      }),
    );

    const WireChangeQueueSlotsInputSchema = Schema.Struct({
      add: Schema.Array(
        Schema.Struct({
          dayOfWeek: Schema.Int,
          time: Schema.Struct({
            hour: Schema.Int,
            minute: Schema.Int,
          }),
        }),
      ),
      remove: Schema.Array(
        Schema.Struct({
          dayOfWeek: Schema.Int,
          time: Schema.Struct({
            hour: Schema.Int,
            minute: Schema.Int,
          }),
        }),
      ),
      timeZone: Schema.String,
      workspaceId: Schema.String,
    });

    const WireChangeQueueSlotsEnvelopeSchema = Schema.fromJsonString(
      Schema.Struct({
        consistency: Schema.optional(Schema.String),
        input: WireChangeQueueSlotsInputSchema,
        options: Schema.optional(
          Schema.Struct({
            consistency: Schema.optional(Schema.String),
          }),
        ),
      }),
    );

    const mockRpcFetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      const reqs = await parseRpcRequests(init?.body);
      const lines = reqs.map((request) => {
        capturedCalls.push({ payloadJson: request.payloadJson, tag: request.tag });
        const reply = request.tag.includes("RegisterWebhookEndpoint")
          ? { endpointId: "wh_wire_1" }
          : null;

        return JSON.stringify({
          _tag: "Exit",
          exit: {
            _tag: "Success",
            value: {
              commandId: "cmd_wire_ok",
              commits: [{ stream: "queue", version: 1 }],
              reply,
              stream: "queue",
              version: 1,
            },
          },
          requestId: request.id,
        });
      });

      return new Response(`${lines.join("\n")}\n`, {
        headers: { "content-type": "application/ndjson" },
        status: 200,
      });
    };

    await withMockLiveFetch(mockRpcFetch, async () => {
      const changeRes = await changeQueueSlotsRpc({
        add: [{ dayOfWeek: 1, time: "09:05" }],
        remove: [{ dayOfWeek: 3, time: "14:30" }],
        timeZone: "Europe/Paris",
        workspaceId: "ws_wire_1",
      });
      assert.isTrue(changeRes.ok);

      const registerRes = await registerWebhookEndpointRpc({
        events: ["post.published"],
        url: "https://hooks.wire.example/peal",
        workspaceId: "ws_wire_1",
      });
      assert.isTrue(registerRes.ok);

      const revokeRes = await revokeWebhookEndpointRpc("ws_wire_1", "wh_wire_old");
      assert.isTrue(revokeRes.ok);

      const rotateRes = await rotateWebhookEndpointRpc({
        events: ["post.published", "post.failed"],
        oldEndpointId: "wh_wire_old",
        url: "https://hooks.wire.example/peal",
        workspaceId: "ws_wire_1",
      });
      assert.isTrue(rotateRes.ok);
    });

    const changeCall = capturedCalls.find((call) => call.tag.includes("ChangeQueueSlots"));
    assert.isDefined(changeCall);
    const decodedChange = Schema.decodeSync(WireChangeQueueSlotsEnvelopeSchema)(
      changeCall.payloadJson,
    );
    assert.deepStrictEqual(decodedChange.input.add, [
      { dayOfWeek: 1, time: { hour: 9, minute: 5 } },
    ]);
    assert.deepStrictEqual(decodedChange.input.remove, [
      { dayOfWeek: 3, time: { hour: 14, minute: 30 } },
    ]);
    assert.strictEqual(decodedChange.input.timeZone, "Europe/Paris");

    const registerCalls = capturedCalls.filter((call) =>
      call.tag.includes("RegisterWebhookEndpoint"),
    );
    const revokeCalls = capturedCalls.filter((call) => call.tag.includes("RevokeWebhookEndpoint"));
    assert.strictEqual(registerCalls.length, 2);
    assert.strictEqual(revokeCalls.length, 2);

    for (const call of [changeCall, ...registerCalls, ...revokeCalls]) {
      const decoded = Schema.decodeSync(WireConsistencySchema)(call.payloadJson);
      const consistency = decoded.consistency ?? decoded.options?.consistency;
      assert.strictEqual(
        consistency,
        "strong",
        `Expected ${call.tag} to send consistency: "strong", got payload ${call.payloadJson}`,
      );
    }
  });

  it.effect(
    "bumps workspaceHydrationSeq and ignores stale in-flight hydration after RemoteWebhookCreated and WebhookRotatedRemote",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const story = yield* Story.make(App, {
          route: AppRoute.SettingsWebhooks({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/settings/webhooks`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "owner@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Owner",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [...snapshot.account.sessions],
              twoFactorEnabled: true,
              userId: "usr_owner",
              workspaces: [
                {
                  ...workspace,
                  webhooks: [],
                  webhooksSynced: true,
                },
              ],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          const hydrateArgs = {
            billingEnabled: false,
            userEmail: "owner@northstar.example",
            userId: "usr_owner",
            userName: "Maya Owner",
            userTwoFactorEnabled: true,
            workspaceId: workspace.id,
            workspaceName: workspace.name,
            workspaceSlug: workspace.slug,
          };

          // 1. RemoteWebhookCreated bumps hydrationSeq so a stale in-flight hydration cannot erase it
          const seqBeforeCreate = story.model.workspaceHydrationSeq[workspace.id] ?? 0;
          story.send(
            AppMessage.RemoteWebhookCreated({
              endpointId: "wh_fresh_1",
              error: null,
              events: ["post.published"],
              ok: true,
              secret: "whsec_synthetic_fresh_create_1234",
              url: "https://hooks.fresh.example/peal",
              workspaceId: workspace.id,
            }),
          );
          const seqAfterCreate = story.model.workspaceHydrationSeq[workspace.id] ?? 0;
          assert.isAbove(seqAfterCreate, seqBeforeCreate);

          // Simulate a stale in-flight hydration from before the create finishing late with empty webhooks
          story.keepPending(HydrateWorkspaceCommand.make(hydrateArgs));
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              error: null,
              failedSections: [],
              hydrationSeq: seqBeforeCreate,
              loadedSections: ["webhooks"],
              syncDrafts: false,
              workspace: {
                ...workspace,
                webhooks: [],
                webhooksSynced: true,
              },
            }),
          );
          assert.strictEqual(story.model.snapshot.workspaces[0]?.webhooks.length, 1);
          assert.strictEqual(story.model.snapshot.workspaces[0]?.webhooks[0]?.id, "wh_fresh_1");
          assert.strictEqual(
            story.model.snapshot.workspaces[0]?.webhooks[0]?.signingSecret,
            "whsec_synthetic_fresh_create_1234",
          );

          // Fresh hydration returns the newly registered webhook and preserves its session secret
          story.resolve(HydrateWorkspaceCommand.make(hydrateArgs), {
            error: null,
            failedSections: [],
            loadedSections: ["webhooks"],
            workspace: {
              ...workspace,
              webhooks: [
                {
                  active: true,
                  events: ["post.published"],
                  id: "wh_fresh_1",
                  lastDeliveryStatus: "",
                  signingSecret: "",
                  url: "https://hooks.fresh.example/peal",
                },
              ],
              webhooksSynced: true,
            },
          });
          assert.strictEqual(story.model.snapshot.workspaces[0]?.webhooks[0]?.id, "wh_fresh_1");
          assert.strictEqual(
            story.model.snapshot.workspaces[0]?.webhooks[0]?.signingSecret,
            "whsec_synthetic_fresh_create_1234",
          );

          // 2. WebhookRotatedRemote bumps hydrationSeq so a stale pre-rotation hydration cannot revert it
          story.send(
            AppMessage.WebhookRotatedRemote({
              error: null,
              newEndpointId: "wh_rotated_2",
              ok: true,
              oldEndpointId: "wh_fresh_1",
              oldEndpointRevoked: true,
              secret: "whsec_synthetic_rotated_secret_5678",
              workspaceId: workspace.id,
            }),
          );
          const seqAfterRotate = story.model.workspaceHydrationSeq[workspace.id] ?? 0;
          assert.isAbove(seqAfterRotate, seqAfterCreate);

          story.keepPending(HydrateWorkspaceCommand.make(hydrateArgs));
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              error: null,
              failedSections: [],
              hydrationSeq: seqAfterCreate,
              loadedSections: ["webhooks"],
              syncDrafts: false,
              workspace: {
                ...workspace,
                webhooks: [
                  {
                    active: true,
                    events: ["post.published"],
                    id: "wh_fresh_1",
                    lastDeliveryStatus: "",
                    signingSecret: "",
                    url: "https://hooks.fresh.example/peal",
                  },
                ],
                webhooksSynced: true,
              },
            }),
          );
          assert.strictEqual(story.model.snapshot.workspaces[0]?.webhooks[0]?.id, "wh_rotated_2");
          assert.strictEqual(
            story.model.snapshot.workspaces[0]?.webhooks[0]?.signingSecret,
            "whsec_synthetic_rotated_secret_5678",
          );

          story.resolve(HydrateWorkspaceCommand.make(hydrateArgs), {
            error: null,
            failedSections: [],
            loadedSections: ["webhooks"],
            workspace: {
              ...workspace,
              webhooks: [
                {
                  active: true,
                  events: ["post.published"],
                  id: "wh_rotated_2",
                  lastDeliveryStatus: "",
                  signingSecret: "",
                  url: "https://hooks.fresh.example/peal",
                },
              ],
              webhooksSynced: true,
            },
          });
          assert.strictEqual(story.model.snapshot.workspaces[0]?.webhooks[0]?.id, "wh_rotated_2");
          assert.strictEqual(
            story.model.snapshot.workspaces[0]?.webhooks[0]?.signingSecret,
            "whsec_synthetic_rotated_secret_5678",
          );
        }, `/${workspace.slug}/settings/webhooks`);
      }).pipe(Effect.scoped),
  );
});
