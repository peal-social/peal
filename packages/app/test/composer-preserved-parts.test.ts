import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { mapDomainPostsViewToSamplePosts, savePostRpc } from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { HydrateWorkspaceCommand, SavePostCommand } from "../src/app/AppCommands.ts";
import { AppNavigation, postToDraft } from "../src/app/AppHelpers.ts";
import {
  ComposerDraft,
  composerStickyFooter,
  composerView,
  evaluateComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { externalReviewView } from "../src/features/review/ExternalReviewView.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { PreservedPostPart } from "../src/state/PreservedPostParts.ts";
import { platformVersionSummary } from "../src/state/PreservedPostParts.ts";
import type { SampleConnection, SampleMediaAsset, SamplePost } from "../src/state/WorkspaceData.ts";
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
  key: (index: number) => globalThis.Array.from(backing.keys())[index] ?? null,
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
    const restore = (key: string, descriptor: PropertyDescriptor | undefined) => {
      Object.defineProperty(
        globalThis,
        key,
        descriptor ?? {
          configurable: true,
          value: undefined,
          writable: true,
        },
      );
    };
    restore("window", origWindow);
    restore("location", origLocation);
    restore("localStorage", origLocal);
    restore("sessionStorage", origSession);
  }
};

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
    const restore = (key: string, descriptor: PropertyDescriptor | undefined) => {
      Object.defineProperty(
        globalThis,
        key,
        descriptor ?? {
          configurable: true,
          value: undefined,
          writable: true,
        },
      );
    };
    restore("window", origWindow);
    restore("location", origLocation);
    restore("localStorage", origLocal);
    restore("sessionStorage", origSession);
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
  const items = globalThis.Array.isArray(parsed) ? parsed : [parsed];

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

const makeRpcCaptureFetch = (capturedCalls: CapturedRpcCall[]): typeof fetch => {
  const handler = async (_input: string | URL | Request, init?: RequestInit) => {
    const requests = await parseRpcRequests(init?.body);
    const responses = requests.map((request) => {
      const payloadJson = JSON.stringify(request.payload ?? {});
      capturedCalls.push({ payloadJson, tag: request.tag });

      return JSON.stringify({
        _tag: "Exit",
        exit: {
          _tag: "Success",
          value: {
            commandId: "cmd_ok",
            commits: [{ stream: "post", version: 2 }],
            reply: request.tag.includes("UpdatePost") ? { revision: 1 } : null,
            stream: "post",
            version: 2,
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

  return Object.assign(handler, { preconnect: () => undefined });
};

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_northstar" }),
  );

const ReviewProbeMessage = UiSchema.TaggedEnum({
  Noop: {},
});

const ProbeMessage = UiSchema.TaggedEnum({
  ChangeFollowUp: { value: Schema.String },
  Noop: {},
  SaveDraft: {},
  SelectPreview: {
    platform: Schema.Literals([
      "linkedin",
      "x",
      "instagram",
      "facebook",
      "tiktok",
      "youtube",
      "threads",
      "bluesky",
    ]),
  },
});

const makeComposerSceneComponent = (
  initialPost: SamplePost,
  xLinkPostsBlockedOnCloud = true,
  connections: readonly SampleConnection[] = testConnections,
) =>
  Html.component({
    message: ProbeMessage,
    model: Schema.Struct({
      draft: ComposerDraft,
      previewPlatform: Schema.NullOr(
        Schema.Literals([
          "linkedin",
          "x",
          "instagram",
          "facebook",
          "tiktok",
          "youtube",
          "threads",
          "bluesky",
        ]),
      ),
      savedCount: Schema.Finite,
    }),
    name: `ComposerPreservedProbe_${initialPost.id}`,
  }).make({
    init: ($) =>
      $.set({
        draft: postToDraft(initialPost, "UTC"),
        previewPlatform: initialPost.platforms[0] ?? null,
        savedCount: 0,
      }),
    update: {
      ChangeFollowUp: ($, { value }) =>
        $.evolve({ draft: { ...$.model.draft, threadFollowUp: value } }),

      Noop: ($) => $.model,

      SaveDraft: ($) => $.evolve({ savedCount: $.model.savedCount + 1 }),

      SelectPreview: ($, { platform }) => $.evolve({ previewPlatform: platform }),
    },
    view: (h, model) => {
      const options = {
        connections,
        draft: model.draft,
        mediaAssets: testMediaAssets,
        onChangeFirstComment: () => ProbeMessage.Noop(),
        onChangeInstagramFormat: () => ProbeMessage.Noop(),
        onChangeScheduledAt: () => ProbeMessage.Noop(),
        onChangeText: () => ProbeMessage.Noop(),
        onChangeThreadFollowUp: (value: string) => ProbeMessage.ChangeFollowUp({ value }),
        onChangeTiktokMode: () => ProbeMessage.Noop(),
        onChangeTitle: () => ProbeMessage.Noop(),
        onChangeXOverride: () => ProbeMessage.Noop(),
        onMoveXLinkToReply: ProbeMessage.Noop(),
        onRemoveXLinksForCloud: ProbeMessage.Noop(),
        onSaveDraft: ProbeMessage.SaveDraft(),
        onSchedulePost: ProbeMessage.Noop(),
        onSelectPreviewPlatform: (
          platform:
            | "linkedin"
            | "x"
            | "instagram"
            | "facebook"
            | "tiktok"
            | "youtube"
            | "threads"
            | "bluesky",
        ) => ProbeMessage.SelectPreview({ platform }),
        onSubmitForReview: ProbeMessage.Noop(),
        onToggleMedia: () => ProbeMessage.Noop(),
        onTogglePlatform: () => ProbeMessage.Noop(),
        onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
        previewPlatform: model.previewPlatform,
        timeZone: "UTC",
        xLinkPostsBlockedOnCloud,
      };

      return h.div.children(
        composerView(h, options),
        composerStickyFooter(h, options),
        h.output.children(`Draft saved (${String(model.savedCount)})`),
      );
    },
  });

const testConnections: readonly SampleConnection[] = [
  {
    expiresInDays: 30,
    handle: "@northstar",
    health: "connected",
    id: "sa_x_1",
    name: "Northstar X",
    platform: "x",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: 30,
    handle: "@northstar.bsky.social",
    health: "connected",
    id: "sa_bsky_1",
    name: "Northstar Bluesky",
    platform: "bluesky",
    xAnalyticsOptIn: false,
  },
  {
    expiresInDays: 30,
    handle: "northstar-co",
    health: "connected",
    id: "sa_li_1",
    name: "Northstar LinkedIn",
    platform: "linkedin",
    xAnalyticsOptIn: false,
  },
];

const testMediaAssets: readonly SampleMediaAsset[] = [
  {
    altText: "Chart showing latency drop",
    byteSize: 220_000,
    contentType: "image/png",
    dimensions: "1200x675",
    durationLabel: null,
    filename: "benchmark-chart.png",
    height: 675,
    id: "media_1",
    width: 1200,
    zeroRecompression: true,
  },
  {
    altText: "Slide two architecture",
    byteSize: 180_000,
    contentType: "image/png",
    dimensions: "1200x675",
    durationLabel: null,
    filename: "slide-2.png",
    height: 675,
    id: "media_2",
    width: 1200,
    zeroRecompression: true,
  },
  {
    altText: "Slide three diagram",
    byteSize: 190_000,
    contentType: "image/png",
    dimensions: "1200x675",
    durationLabel: null,
    filename: "slide-3.png",
    height: 675,
    id: "media_3",
    width: 1200,
    zeroRecompression: true,
  },
];

const normalizePart = (part: PreservedPostPart): PreservedPostPart => ({
  ...(part.altTextByMediaId !== undefined && Object.keys(part.altTextByMediaId).length > 0
    ? { altTextByMediaId: part.altTextByMediaId }
    : {}),
  mediaIds: [...part.mediaIds],
  text: part.text,
});

const makePartsGen = (prefix: string) =>
  gen
    .array(
      gen.record({
        altText: gen.option(gen.constantFrom("Diagram", "Metric card", "Photo")),
        hasMedia: gen.bool(),
        text: gen.constantFrom(
          `${prefix} alpha`,
          `${prefix} beta`,
          `${prefix} gamma`,
          `${prefix} delta`,
          `${prefix} epsilon`,
        ),
      }),
      { maxLength: 5, minLength: 1 },
    )
    .map((entries): readonly PreservedPostPart[] =>
      entries.map((entry, index) => {
        const mediaId = `${prefix}_m_${String(index)}`;
        const mediaIds = entry.hasMedia ? [mediaId] : [];
        const altTextByMediaId =
          entry.hasMedia && entry.altText !== null && entry.altText !== undefined
            ? { [mediaId]: entry.altText }
            : undefined;

        return {
          ...(altTextByMediaId !== undefined ? { altTextByMediaId } : {}),
          mediaIds,
          text: `${entry.text} #${String(index + 1)}`,
        };
      }),
    );

const xConnection = (id: string, name: string): SampleConnection => ({
  expiresInDays: 30,
  handle: `@${id}`,
  health: "connected",
  id,
  name,
  platform: "x",
  xAnalyticsOptIn: false,
});

const xAccounts = [
  xConnection("x1", "North X"),
  xConnection("x2", "South X"),
  xConnection("x3", "West X"),
] as const;

const textPart = (text: string): PreservedPostPart => ({ mediaIds: [], text });

const mapXPost = (
  parts: readonly PreservedPostPart[],
  versions: ReadonlyArray<readonly PreservedPostPart[] | null | undefined>,
) => {
  const [post] = mapDomainPostsViewToSamplePosts(
    {
      post_multi_x: {
        parts,
        previewText: parts[0]?.text ?? "",
        scheduledAt: null,
        status: "draft",
        targets: versions.map((version, index) => ({
          ...(version !== null && version !== undefined ? { overrideParts: version } : {}),
          platform: "x" as const,
          socialAccountId: `x${String(index + 1)}`,
          targetId: `tgt_x${String(index + 1)}`,
        })),
        title: "Multi X",
      },
    },
    [],
    "UTC",
  );
  assert.isDefined(post);

  return post;
};

const saveDraftParts = async (
  post: SamplePost,
  connections: readonly SampleConnection[],
  edit: Partial<ComposerDraft> = {},
) => {
  const draft = { ...postToDraft(post, "UTC"), ...edit };
  const calls: CapturedRpcCall[] = [];
  const result = await withMockLiveFetch(makeRpcCaptureFetch(calls), () =>
    savePostRpc({
      altTextByMediaId: post.altTextByMediaId,
      connections,
      editingPostId: draft.editingPostId,
      existingTargetIdByKey: post.targetIdByKey,
      firstComment: draft.firstComment,
      instagramFormat: draft.instagramFormat,
      mediaIds: draft.mediaIds,
      mode: "draft",
      platforms: draft.platforms,
      preservedParts: draft.preservedParts,
      scheduledAt: null,
      targetFirstComments: draft.targetFirstComments,
      text: draft.text,
      threadFollowUp: draft.threadFollowUp,
      tiktokMode: draft.tiktokMode,
      timeZone: "UTC",
      title: draft.title,
      workspaceId: "ws_northstar",
      xOverrideText: draft.xOverrideText,
      xThreadFollowUpOverride: draft.xThreadFollowUpOverride ?? null,
    }),
  );
  assert.isTrue(result.ok);
  const updateCall = calls.find((call) => call.tag.includes("UpdatePost"));
  assert.isDefined(updateCall);
  const saved = decodeWirePostPayload(updateCall.payloadJson);

  return {
    draft,
    effectiveByAccount: Object.fromEntries(
      saved.targets.map((target) => [
        target.socialAccountId ?? "",
        (target.overrideParts ?? saved.parts).map(normalizePart),
      ]),
    ),
    saved,
  };
};

describe("PR 4C-B: composer preserved parts & per-platform versions", () => {
  // 1. Property test with @anomaly/tear/pbt
  propTest(
    "round-trips effective parts per target across random shared threads and X / Bluesky / LinkedIn overrides",
    property(
      gen.record({
        bskyOverride: gen.option(makePartsGen("bsky")),
        liOverride: gen.option(makePartsGen("li")),
        sharedParts: makePartsGen("shared"),
        xOverride: gen.option(makePartsGen("x")),
      }),
      async ({ bskyOverride, liOverride, sharedParts, xOverride }) => {
        const sharedFirst = sharedParts[0];
        assert.isDefined(sharedFirst);

        // Spec §4.5: X part 1 uses the composer's shared media picker.
        const normalizedXOverride =
          xOverride !== null && xOverride !== undefined
            ? xOverride.map((part, index) =>
                index === 0
                  ? {
                      ...(sharedFirst.altTextByMediaId !== undefined
                        ? { altTextByMediaId: sharedFirst.altTextByMediaId }
                        : {}),
                      mediaIds: [...sharedFirst.mediaIds],
                      text: part.text,
                    }
                  : part,
              )
            : undefined;

        const serverTargets = [
          {
            ...(normalizedXOverride !== undefined ? { overrideParts: normalizedXOverride } : {}),
            platform: "x" as const,
            socialAccountId: "sa_x_1",
            targetId: "tgt_x_1",
          },
          {
            ...(bskyOverride !== null && bskyOverride !== undefined
              ? { overrideParts: bskyOverride }
              : {}),
            platform: "bluesky" as const,
            socialAccountId: "sa_bsky_1",
            targetId: "tgt_bsky_1",
          },
          {
            ...(liOverride !== null && liOverride !== undefined
              ? { overrideParts: liOverride }
              : {}),
            platform: "linkedin" as const,
            socialAccountId: "sa_li_1",
            targetId: "tgt_li_1",
          },
        ];

        const [mapped] = mapDomainPostsViewToSamplePosts(
          {
            post_pbt: {
              parts: sharedParts,
              previewText: sharedFirst.text,
              scheduledAt: null,
              status: "draft",
              targets: serverTargets,
              title: "PBT Post",
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(mapped);

        const draft = postToDraft(mapped, "UTC");
        const capturedCalls: CapturedRpcCall[] = [];
        const rpcFetch = makeRpcCaptureFetch(capturedCalls);

        const result = await withMockLiveFetch(rpcFetch, () =>
          savePostRpc({
            altTextByMediaId: mapped.altTextByMediaId,
            connections: testConnections,
            editingPostId: draft.editingPostId,
            existingTargetIdByKey: mapped.targetIdByKey,
            firstComment: draft.firstComment,
            instagramFormat: draft.instagramFormat,
            mediaIds: draft.mediaIds,
            mode: "draft",
            platforms: draft.platforms,
            preservedParts: draft.preservedParts,
            scheduledAt: null,
            targetFirstComments: draft.targetFirstComments,
            text: draft.text,
            threadFollowUp: draft.threadFollowUp,
            tiktokMode: draft.tiktokMode,
            timeZone: "UTC",
            title: draft.title,
            workspaceId: "ws_northstar",
            xOverrideText: draft.xOverrideText,
            xThreadFollowUpOverride: draft.xThreadFollowUpOverride ?? null,
          }),
        );
        assert.isTrue(result.ok);

        const updateCall = capturedCalls.find((call) => call.tag.includes("UpdatePost"));
        assert.isDefined(updateCall);
        const saved = decodeWirePostPayload(updateCall.payloadJson);

        const effectiveSavedFor = (platform: string) => {
          const target = saved.targets.find((item) => item.platform === platform);
          assert.isDefined(target);

          return (target.overrideParts ?? saved.parts).map(normalizePart);
        };

        assert.deepStrictEqual(
          effectiveSavedFor("x"),
          (normalizedXOverride ?? sharedParts).map(normalizePart),
        );
        assert.deepStrictEqual(
          effectiveSavedFor("bluesky"),
          (bskyOverride ?? sharedParts).map(normalizePart),
        );

        let expectedLinkedIn: readonly PreservedPostPart[];
        if (liOverride !== null && liOverride !== undefined) {
          expectedLinkedIn = liOverride;
        } else if (sharedParts.length > 1) {
          expectedLinkedIn = [sharedFirst];
        } else {
          expectedLinkedIn = sharedParts;
        }
        assert.deepStrictEqual(effectiveSavedFor("linkedin"), expectedLinkedIn.map(normalizePart));
      },
    ),
  );

  // 2. Editing part 1 and part 2 on a 5-part post keeps media and alt text on parts 2 to 5 unchanged.
  it("keeps media and alt text on parts 2 to 5 when editing parts 1 and 2", async () => {
    const serverParts: readonly PreservedPostPart[] = [
      {
        altTextByMediaId: { media_1: "Primary alt" },
        mediaIds: ["media_1"],
        text: "Original part 1",
      },
      {
        altTextByMediaId: { media_2: "Part 2 alt" },
        mediaIds: ["media_2"],
        text: "Original part 2",
      },
      {
        altTextByMediaId: { media_3: "Part 3 alt" },
        mediaIds: ["media_3"],
        text: "Part 3 untouched",
      },
      { mediaIds: [], text: "Part 4 untouched" },
      {
        altTextByMediaId: { media_5: "Part 5 alt" },
        mediaIds: ["media_5"],
        text: "Part 5 untouched",
      },
    ];

    const [post] = mapDomainPostsViewToSamplePosts(
      {
        post_5_parts: {
          parts: serverParts,
          previewText: "Original part 1",
          scheduledAt: null,
          status: "draft",
          targets: [
            { platform: "x", socialAccountId: "sa_x_1", targetId: "tgt_x_1" },
            { platform: "bluesky", socialAccountId: "sa_bsky_1", targetId: "tgt_bsky_1" },
          ],
          title: "Five part thread",
        },
      },
      [],
      "UTC",
    );
    assert.isDefined(post);

    const draft = {
      ...postToDraft(post, "UTC"),
      text: "Edited part 1",
      threadFollowUp: "Edited part 2",
    };

    const capturedCalls: CapturedRpcCall[] = [];
    const result = await withMockLiveFetch(makeRpcCaptureFetch(capturedCalls), () =>
      savePostRpc({
        altTextByMediaId: post.altTextByMediaId,
        connections: testConnections,
        editingPostId: draft.editingPostId,
        existingTargetIdByKey: post.targetIdByKey,
        firstComment: draft.firstComment,
        instagramFormat: draft.instagramFormat,
        mediaIds: draft.mediaIds,
        mode: "draft",
        platforms: draft.platforms,
        preservedParts: draft.preservedParts,
        scheduledAt: null,
        text: draft.text,
        threadFollowUp: draft.threadFollowUp,
        tiktokMode: draft.tiktokMode,
        timeZone: "UTC",
        title: draft.title,
        workspaceId: "ws_northstar",
        xOverrideText: draft.xOverrideText,
        xThreadFollowUpOverride: draft.xThreadFollowUpOverride ?? null,
      }),
    );
    assert.isTrue(result.ok);

    const updateCall = capturedCalls.find((call) => call.tag.includes("UpdatePost"));
    assert.isDefined(updateCall);
    const saved = decodeWirePostPayload(updateCall.payloadJson);

    assert.deepStrictEqual(saved.parts.map(normalizePart), [
      {
        altTextByMediaId: { media_1: "Primary alt" },
        mediaIds: ["media_1"],
        text: "Edited part 1",
      },
      {
        altTextByMediaId: { media_2: "Part 2 alt" },
        mediaIds: ["media_2"],
        text: "Edited part 2",
      },
      {
        altTextByMediaId: { media_3: "Part 3 alt" },
        mediaIds: ["media_3"],
        text: "Part 3 untouched",
      },
      { mediaIds: [], text: "Part 4 untouched" },
      {
        altTextByMediaId: { media_5: "Part 5 alt" },
        mediaIds: ["media_5"],
        text: "Part 5 untouched",
      },
    ]);
  });

  // 3. "Remove links for X" on a 5-part X and Bluesky post: X gets 5 parts, Bluesky keeps the shared thread.
  it.effect(
    "keeps all 5 parts on X and the shared thread on Bluesky after Remove links for X",
    () =>
      Effect.gen(function* () {
        const serverParts: readonly PreservedPostPart[] = [
          { mediaIds: [], text: "Launch details at https://peal.social/changelog" },
          { mediaIds: ["media_2"], text: "Docs at https://peal.social/docs" },
          { mediaIds: [], text: "Part 3 benchmarks" },
          { mediaIds: [], text: "Part 4 architecture" },
          { mediaIds: [], text: "Part 5 roadmap" },
        ];

        const [post] = mapDomainPostsViewToSamplePosts(
          {
            post_x_bsky_5: {
              parts: serverParts,
              previewText: serverParts[0]?.text ?? "",
              scheduledAt: null,
              status: "draft",
              targets: [
                { platform: "x", socialAccountId: "sa_x_1", targetId: "tgt_x_1" },
                { platform: "bluesky", socialAccountId: "sa_bsky_1", targetId: "tgt_bsky_1" },
              ],
              title: "Cloud X link strip 5-part",
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(post);

        const snapshot = makeInitialWorkspaceSnapshot();
        const baseWs = snapshot.workspaces[0];
        assert.isDefined(baseWs);
        const customWs = {
          ...baseWs,
          connections: [...testConnections],
          posts: [post, ...baseWs.posts],
        };

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: customWs.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${customWs.slug}/publish`)));

        story.loaded("persistedWorkspace", snapshot);
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: false,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_1",
            workspaces: [customWs],
          }),
        );
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.send(AppMessage.OpenedPostInComposer({ postId: post.id }));
        story.resolve(
          AppNavigation.PublishPost.push({
            params: { postId: post.id, workspace: customWs.slug },
          }),
          "navigated",
        );
        story.send(AppMessage.RemovedXLinksForCloud());

        const draftAfterStrip = story.model.composerDraft;
        assert.equal(draftAfterStrip.xOverrideText, "Launch details at");
        assert.equal(draftAfterStrip.xThreadFollowUpOverride, "Docs at");
        assert.equal(draftAfterStrip.text, "Launch details at https://peal.social/changelog");
        assert.equal(draftAfterStrip.threadFollowUp, "Docs at https://peal.social/docs");

        const capturedCalls: CapturedRpcCall[] = [];
        const result = yield* Effect.promise(() =>
          withMockLiveFetch(makeRpcCaptureFetch(capturedCalls), () =>
            savePostRpc({
              connections: testConnections,
              editingPostId: draftAfterStrip.editingPostId,
              existingTargetIdByKey: post.targetIdByKey,
              firstComment: draftAfterStrip.firstComment,
              instagramFormat: draftAfterStrip.instagramFormat,
              mediaIds: draftAfterStrip.mediaIds,
              mode: "draft",
              platforms: draftAfterStrip.platforms,
              preservedParts: draftAfterStrip.preservedParts,
              scheduledAt: null,
              text: draftAfterStrip.text,
              threadFollowUp: draftAfterStrip.threadFollowUp,
              tiktokMode: draftAfterStrip.tiktokMode,
              timeZone: "UTC",
              title: draftAfterStrip.title,
              workspaceId: "ws_northstar",
              xOverrideText: draftAfterStrip.xOverrideText,
              xThreadFollowUpOverride: draftAfterStrip.xThreadFollowUpOverride ?? null,
            }),
          ),
        );
        assert.isTrue(result.ok);

        const updateCall = capturedCalls.find((call) => call.tag.includes("UpdatePost"));
        assert.isDefined(updateCall);
        const saved = decodeWirePostPayload(updateCall.payloadJson);

        const xTarget = saved.targets.find((item) => item.platform === "x");
        const bskyTarget = saved.targets.find((item) => item.platform === "bluesky");
        assert.isDefined(xTarget?.overrideParts);
        assert.isUndefined(bskyTarget?.overrideParts);

        assert.deepStrictEqual(
          xTarget.overrideParts.map((part) => ({ mediaIds: part.mediaIds, text: part.text })),
          [
            { mediaIds: [], text: "Launch details at" },
            { mediaIds: ["media_2"], text: "Docs at" },
            { mediaIds: [], text: "Part 3 benchmarks" },
            { mediaIds: [], text: "Part 4 architecture" },
            { mediaIds: [], text: "Part 5 roadmap" },
          ],
        );
        assert.deepStrictEqual(
          saved.parts.map((part) => ({ mediaIds: part.mediaIds, text: part.text })),
          [
            { mediaIds: [], text: "Launch details at https://peal.social/changelog" },
            { mediaIds: ["media_2"], text: "Docs at https://peal.social/docs" },
            { mediaIds: [], text: "Part 3 benchmarks" },
            { mediaIds: [], text: "Part 4 architecture" },
            { mediaIds: [], text: "Part 5 roadmap" },
          ],
        );
      }),
  );

  // 4. LinkedIn regression: save a post with a self-reply twice, changing the text in between.
  it("updates LinkedIn [part 1] when saving a post with a self-reply twice with new text", async () => {
    const capturedCalls: CapturedRpcCall[] = [];
    const rpcFetch = makeRpcCaptureFetch(capturedCalls);

    // First save: LinkedIn + X with self-reply -> composer writes overrideParts: [part 1] on LinkedIn.
    const firstRes = await withMockLiveFetch(rpcFetch, () =>
      savePostRpc({
        connections: testConnections,
        editingPostId: "post_li_reg",
        firstComment: "",
        instagramFormat: "feed",
        mediaIds: ["media_1"],
        mode: "draft",
        platforms: ["linkedin", "x"],
        scheduledAt: null,
        text: "Version 1 copy",
        threadFollowUp: "Thread reply",
        tiktokMode: "directPost",
        timeZone: "UTC",
        title: "LinkedIn regression",
        workspaceId: "ws_northstar",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      }),
    );
    assert.isTrue(firstRes.ok);
    const firstPayload = decodeWirePostPayload(capturedCalls[0]?.payloadJson ?? "{}");
    const firstLiTarget = firstPayload.targets.find((item) => item.platform === "linkedin");
    assert.deepStrictEqual(firstLiTarget?.overrideParts, [
      { mediaIds: ["media_1"], text: "Version 1 copy" },
    ]);

    // Hydrate that exact server response back into SamplePost -> ComposerDraft.
    const [hydrated] = mapDomainPostsViewToSamplePosts(
      {
        post_li_reg: {
          parts: firstPayload.parts,
          previewText: firstPayload.parts[0]?.text ?? "",
          scheduledAt: null,
          status: "draft",
          targets: firstPayload.targets.map((target) => ({
            ...(target.overrideParts !== undefined ? { overrideParts: target.overrideParts } : {}),
            platform: target.platform === "x" ? "x" : "linkedin",
            socialAccountId: target.socialAccountId ?? "",
            targetId: target.targetId ?? "",
          })),
          title: "LinkedIn regression",
        },
      },
      [],
      "UTC",
    );
    assert.isDefined(hydrated);
    assert.isUndefined(hydrated.preservedParts);

    // Second save with edited text: LinkedIn [part 1] must carry "Version 2 copy", not "Version 1 copy".
    const draft2 = {
      ...postToDraft(hydrated, "UTC"),
      text: "Version 2 copy",
    };
    capturedCalls.length = 0;
    const secondRes = await withMockLiveFetch(rpcFetch, () =>
      savePostRpc({
        connections: testConnections,
        editingPostId: draft2.editingPostId,
        existingTargetIdByKey: hydrated.targetIdByKey,
        firstComment: draft2.firstComment,
        instagramFormat: draft2.instagramFormat,
        mediaIds: draft2.mediaIds,
        mode: "draft",
        platforms: draft2.platforms,
        preservedParts: draft2.preservedParts,
        scheduledAt: null,
        text: draft2.text,
        threadFollowUp: draft2.threadFollowUp,
        tiktokMode: draft2.tiktokMode,
        timeZone: "UTC",
        title: draft2.title,
        workspaceId: "ws_northstar",
        xOverrideText: draft2.xOverrideText,
        xThreadFollowUpOverride: draft2.xThreadFollowUpOverride ?? null,
      }),
    );
    assert.isTrue(secondRes.ok);
    const secondPayload = decodeWirePostPayload(capturedCalls[0]?.payloadJson ?? "{}");
    const secondLiTarget = secondPayload.targets.find((item) => item.platform === "linkedin");
    assert.deepStrictEqual(secondLiTarget?.overrideParts, [
      { mediaIds: ["media_1"], text: "Version 2 copy" },
    ]);
  });

  // 5. Story: SavedComposerPost -> PostSavedRemote -> second save keeps preservedParts; same for DuplicatedPost & demo branch.
  it.effect(
    "preserves trailing parts across SavedComposerPost, PostSavedRemote, second save, DuplicatedPost, and demo saves",
    () =>
      Effect.gen(function* () {
        const preserved = {
          overridePartsByTargetKey: {
            "linkedin:sa_li_1": [{ mediaIds: [], text: "LinkedIn custom copy" }],
          },
          tail: [
            { mediaIds: ["media_2"], text: "Part 2 reply" },
            { mediaIds: [], text: "Part 3 preserved" },
            { mediaIds: ["media_3"], text: "Part 4 preserved" },
          ],
          xTail: [
            { mediaIds: [], text: "X part 2" },
            { mediaIds: [], text: "X part 3" },
          ],
        };

        const fivePartPost: SamplePost = {
          dayOfWeek: "Tue",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "",
          id: "post_story_5",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: ["media_1"],
          platforms: ["x", "bluesky", "linkedin"],
          preservedParts: preserved,
          scheduledAt: null,
          scheduledAtLabel: "Draft",
          sortOrder: 1,
          status: "draft",
          text: "Part 1 copy",
          threadFollowUp: "Part 2 reply",
          tiktokMode: "directPost",
          title: "Preserved thread",
          xOverrideText: "X part 1",
          xThreadFollowUpOverride: "X part 2",
        };

        // Live mode: SavedComposerPost -> PostSavedRemote -> second SavedComposerPost + DuplicatedPost
        const snapshot = makeInitialWorkspaceSnapshot();
        const liveWs = {
          ...makeEmptyWorkspaceRecord({ id: "ws_live", name: "Northstar", slug: "northstar" }),
          connections: [...testConnections],
          posts: [fivePartPost],
        };

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "user_1",
              workspaces: [liveWs],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.send(AppMessage.OpenedPostInComposer({ postId: fivePartPost.id }));
          story.resolve(
            AppNavigation.PublishPost.push({
              params: { postId: fivePartPost.id, workspace: "northstar" },
            }),
            "navigated",
          );
          story.send(AppMessage.ChangedComposerText({ value: "Part 1 edited once" }));
          story.send(AppMessage.SavedComposerPost({ status: "draft" }));

          story.resolve(
            SavePostCommand.make({
              connections: [...testConnections],
              editingPostId: fivePartPost.id,
              instagramFormat: "feed",
              mediaIds: ["media_1"],
              mode: "draft",
              platforms: ["x", "bluesky", "linkedin"],
              preservedParts: preserved,
              scheduledAt: null,
              text: "Part 1 edited once",
              threadFollowUp: "Part 2 reply",
              tiktokMode: "directPost",
              timeZone: liveWs.timezone,
              title: "Preserved thread",
              workspaceId: liveWs.id,
              xOverrideText: "X part 1",
              xThreadFollowUpOverride: "X part 2",
            }),
            { data: { postId: fivePartPost.id }, ok: true },
          );
          story.resolve(HydrateWorkspaceCommand, {
            error: null,
            failedSections: [],
            loadedSections: ["posts"],
            workspace: story.model.snapshot.workspaces[0] ?? liveWs,
          });

          // Second save sends the exact same preservedParts.
          story.send(AppMessage.ChangedComposerText({ value: "Part 1 edited twice" }));
          story.send(AppMessage.SavedComposerPost({ status: "draft" }));
          story.resolve(
            SavePostCommand.make({
              connections: [...testConnections],
              editingPostId: fivePartPost.id,
              existingTargetIdByKey: {
                "bluesky:sa_bsky_1": "tgt_bluesky_sa_bsky_1",
                "linkedin:sa_li_1": "tgt_linkedin_sa_li_1",
                "x:sa_x_1": "tgt_x_sa_x_1",
              },
              instagramFormat: "feed",
              mediaIds: ["media_1"],
              mode: "draft",
              platforms: ["x", "bluesky", "linkedin"],
              preservedParts: preserved,
              scheduledAt: null,
              text: "Part 1 edited twice",
              threadFollowUp: "Part 2 reply",
              tiktokMode: "directPost",
              timeZone: liveWs.timezone,
              title: "Preserved thread",
              workspaceId: liveWs.id,
              xOverrideText: "X part 1",
              xThreadFollowUpOverride: "X part 2",
            }),
            { data: { postId: fivePartPost.id }, ok: true },
          );
          story.resolve(HydrateWorkspaceCommand, {
            error: null,
            failedSections: [],
            loadedSections: ["posts"],
            workspace: story.model.snapshot.workspaces[0] ?? liveWs,
          });

          // DuplicatedPost sends both preservedParts and xThreadFollowUpOverride.
          story.send(AppMessage.DuplicatedPost({ postId: fivePartPost.id }));
          story.resolve(
            SavePostCommand.make({
              connections: [...testConnections],
              editingPostId: null,
              existingTargetIdByKey: {
                "bluesky:sa_bsky_1": "tgt_bluesky_sa_bsky_1",
                "linkedin:sa_li_1": "tgt_linkedin_sa_li_1",
                "x:sa_x_1": "tgt_x_sa_x_1",
              },
              instagramFormat: "feed",
              mediaIds: ["media_1"],
              mode: "draft",
              platforms: ["x", "bluesky", "linkedin"],
              preservedParts: preserved,
              scheduledAt: null,
              text: "Part 1 edited twice",
              threadFollowUp: "Part 2 reply",
              tiktokMode: "directPost",
              timeZone: liveWs.timezone,
              title: "Preserved thread (Copy)",
              workspaceId: liveWs.id,
              xOverrideText: "X part 1",
              xThreadFollowUpOverride: "X part 2",
            }),
            { data: { postId: "post_dup_saved" }, ok: true },
          );
          story.resolve(HydrateWorkspaceCommand, {
            error: null,
            failedSections: [],
            loadedSections: ["posts"],
            workspace: story.model.snapshot.workspaces[0] ?? liveWs,
          });
        });

        // Demo mode: SavedComposerPost and DuplicatedPost keep preservedParts on workspace posts.
        const demoWs = snapshot.workspaces[0];
        assert.isDefined(demoWs);
        const demoCustomWs = {
          ...demoWs,
          connections: [...testConnections],
          posts: [fivePartPost, ...demoWs.posts],
        };
        const demoStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: demoCustomWs.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${demoCustomWs.slug}/publish`)));

        demoStory.loaded("persistedWorkspace", snapshot);
        demoStory.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: false,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya",
            oauthProviders: null,
            sessionEpoch: demoStory.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_1",
            workspaces: [demoCustomWs],
          }),
        );
        demoStory.loaded("persistedWorkspace", demoStory.model.snapshot);

        demoStory.send(AppMessage.OpenedPostInComposer({ postId: fivePartPost.id }));
        demoStory.resolve(
          AppNavigation.PublishPost.push({
            params: { postId: fivePartPost.id, workspace: demoCustomWs.slug },
          }),
          "navigated",
        );
        demoStory.send(AppMessage.ChangedComposerText({ value: "Demo edited part 1" }));
        demoStory.send(AppMessage.SavedComposerPost({ status: "draft" }));

        const updatedDemoPost = demoStory.model.snapshot.workspaces[0]?.posts.find(
          (item) => item.id === fivePartPost.id,
        );
        assert.deepStrictEqual(updatedDemoPost?.preservedParts, preserved);

        demoStory.send(AppMessage.DuplicatedPost({ postId: fivePartPost.id }));
        const duplicatedDemoPost = demoStory.model.snapshot.workspaces[0]?.posts.find(
          (item) => item.title === "Preserved thread (Copy)",
        );
        assert.deepStrictEqual(duplicatedDemoPost?.preservedParts, preserved);
        assert.equal(duplicatedDemoPost?.xThreadFollowUpOverride, "X part 2");
      }),
  );

  // 6. Scene & validation: notice shows count, absent on 2-part post, link in part 4 blocks Cloud schedule but not Save draft, plus review view.
  it.effect(
    "renders preserved-parts and own-version notices, read-only preview parts, and Cloud part-4 link guard",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const baseWs = snapshot.workspaces[0];
        assert.isDefined(baseWs);

        const fivePartCloudLinkPost: SamplePost = {
          dayOfWeek: "Wed",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "",
          id: "post_5_cloud_link",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: ["media_1"],
          platforms: ["x", "bluesky"],
          preservedParts: {
            overridePartsByTargetKey: {
              "bluesky:sa_bsky_1": [
                { mediaIds: ["media_2"], text: "Bluesky custom part 1" },
                { mediaIds: [], text: "Bluesky custom part 2" },
              ],
            },
            tail: [
              { mediaIds: [], text: "Part 2 self-reply" },
              { mediaIds: [], text: "Part 3 detail" },
              { mediaIds: [], text: "Part 4 check https://peal.social/docs" },
              { mediaIds: [], text: "Part 5 wrap-up" },
            ],
          },
          scheduledAt: "2027-06-15T14:00:00.000Z",
          scheduledAtLabel: "Jun 15, 2027",
          sortOrder: 1,
          status: "draft",
          text: "Part 1 main copy",
          threadFollowUp: "Part 2 self-reply",
          tiktokMode: "directPost",
          title: "Five part with link in part 4",
          xOverrideText: "",
        };

        const twoPartPost: SamplePost = {
          ...fivePartCloudLinkPost,
          id: "post_2_plain",
          preservedParts: undefined,
          text: "Plain part 1",
          threadFollowUp: "Plain part 2",
          title: "Two part post",
        };

        // Open 5-part post in composer scene.
        const fivePartScene = yield* HtmlScene.make(
          makeComposerSceneComponent(fivePartCloudLinkPost, true),
          {},
        );

        fivePartScene.expect(Locator.text("3 more parts are kept")).toExist();
        fivePartScene
          .expect(
            Locator.text(
              "This post has more parts than the composer can edit. The 3 parts after the self-reply are saved and published unchanged. Edit them through the API or MCP.",
            ),
          )
          .toExist();
        fivePartScene.expect(Locator.text("Bluesky has its own version")).toExist();
        fivePartScene.expect(HtmlLocator.role("textbox", { name: "Self-reply (2/5)" })).toExist();
        fivePartScene.expect(Locator.text("Self-reply · 2/5")).toExist();
        fivePartScene.expect(Locator.text("Self-reply · 3/5")).toExist();
        fivePartScene.expect(Locator.text("Part 3 detail")).toExist();
        fivePartScene.expect(Locator.text("Self-reply · 4/5")).toExist();
        fivePartScene.expect(Locator.text("Self-reply · 5/5")).toExist();
        fivePartScene.expect(Locator.text("Part 5 wrap-up")).toExist();

        // Part 4 X link on Cloud blocks Schedule & Send for review, does NOT show "Remove links for X", and keeps Save draft enabled.
        fivePartScene
          .expect(
            Locator.text(
              "Part 4 contains a link, and X posts can't have links. Edit it through the API or MCP.",
              { exact: false },
            ),
          )
          .toExist();
        fivePartScene.expect(Locator.text("Remove links for X", { exact: false })).toBeAbsent();
        fivePartScene
          .expect(HtmlLocator.role("button", { name: "Schedule" }))
          .toHaveAttribute("aria-disabled", "true");
        fivePartScene
          .expect(HtmlLocator.role("button", { name: "Send for review" }))
          .toHaveAttribute("aria-disabled", "true");
        fivePartScene.click(HtmlLocator.role("button", { name: "Save draft" }));
        fivePartScene.expect(Locator.text("Draft saved (1)")).toExist();

        // Clearing part 2 shifts trailing parts up (part 4 becomes part 3 in validation & preview).
        fivePartScene.type(HtmlLocator.role("textbox", { name: "Self-reply (2/5)" }), "");
        fivePartScene
          .expect(
            Locator.text(
              "Part 3 contains a link, and X posts can't have links. Edit it through the API or MCP.",
              { exact: false },
            ),
          )
          .toExist();
        fivePartScene.expect(Locator.text("Self-reply · 2/4")).toExist();

        // Switching preview to Bluesky displays Bluesky's own version instead of shared text.
        fivePartScene.click(HtmlLocator.role("button", { name: "Preview Bluesky" }));
        fivePartScene.expect(Locator.text("Bluesky custom part 1")).toExist();
        fivePartScene.expect(Locator.text("Bluesky custom part 2")).toExist();
        fivePartScene.expect(Locator.text("slide-2.png")).toExist();

        // Open 2-part post: preserved-parts notice and own-version notice are absent, label stays 2/2.
        const twoPartScene = yield* HtmlScene.make(
          makeComposerSceneComponent(twoPartPost, true),
          {},
        );

        twoPartScene.expect(Locator.text("more parts are kept", { exact: false })).toBeAbsent();
        twoPartScene.expect(Locator.text("more part is kept", { exact: false })).toBeAbsent();
        twoPartScene.expect(Locator.text("has its own version", { exact: false })).toBeAbsent();
        twoPartScene.expect(HtmlLocator.role("textbox", { name: "Self-reply (2/2)" })).toExist();
      }),
  );

  it.effect(
    "validates trailing part length, BYO X trailing links, own-version media, and in-app review parts",
    () =>
      Effect.gen(function* () {
        const longPart = "a".repeat(320);
        const draft = postToDraft(
          {
            dayOfWeek: "Thu",
            draftPreservedOnFailure: false,
            failureReason: null,
            firstComment: "",
            id: "post_eval",
            instagramFormat: "feed",
            linkedAdCampaignId: null,
            liveVerified: false,
            liveVerifiedNote: null,
            mediaIds: ["media_1"],
            platforms: ["x", "bluesky", "instagram"],
            preservedParts: {
              overridePartsByTargetKey: {
                "instagram:sa_ig_1": [{ mediaIds: [], text: "IG own version without media" }],
              },
              tail: [
                { mediaIds: ["media_2"], text: "Part 2 reply" },
                { mediaIds: [], text: "Part 3 ok" },
                { mediaIds: [], text: `${longPart} https://peal.social/docs` },
              ],
            },
            scheduledAt: null,
            scheduledAtLabel: "Draft",
            sortOrder: 1,
            status: "inReview",
            text: "Part 1",
            threadFollowUp: "Part 2 reply",
            tiktokMode: "directPost",
            title: "Eval check",
            xOverrideText: "",
          },
          "UTC",
        );

        // On Peal Cloud: trailing_part_too_long on X and Bluesky, trailing_part_x_link on X (not xHasLink),
        // and Instagram validates its own version's empty mediaIds rather than draft.mediaIds.
        const cloudEval = evaluateComposerDraft(draft, testMediaAssets, true);
        assert.isFalse(cloudEval.xHasLink);
        const bskyIssues =
          cloudEval.platformValidations.find((entry) => entry.platform === "bluesky")?.issues ?? [];
        assert.isTrue(
          bskyIssues.some(
            (issue) =>
              issue.code === "trailing_part_too_long" &&
              issue.message.includes("Part 4 exceeds the Bluesky limit"),
          ),
        );
        const xIssues =
          cloudEval.platformValidations.find((entry) => entry.platform === "x")?.issues ?? [];
        assert.isTrue(xIssues.some((issue) => issue.code === "trailing_part_x_link"));
        const igIssues =
          cloudEval.platformValidations.find((entry) => entry.platform === "instagram")?.issues ??
          [];
        assert.isTrue(igIssues.some((issue) => issue.code === "media_required"));

        // On BYO / self-hosted: trailing X links set xHasLink so the cost confirmation appears,
        // and trailing_part_x_link is not emitted.
        const byoEval = evaluateComposerDraft(draft, testMediaAssets, false);
        assert.isTrue(byoEval.xHasLink);
        assert.isTrue(byoEval.xLinkBlocked);
        const byoXIssues =
          byoEval.platformValidations.find((entry) => entry.platform === "x")?.issues ?? [];
        assert.isFalse(byoXIssues.some((issue) => issue.code === "trailing_part_x_link"));

        // In-app review (externalReviewView) renders all 4 parts when explicit postPartsById is omitted.
        const ReviewProbe = Html.component({
          message: ReviewProbeMessage,
          model: Schema.Null,
          name: "ReviewPreservedPartsProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            externalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              mediaAssets: testMediaAssets,
              onChangeComment: () => ReviewProbeMessage.Noop(),
              onChangeReviewerName: () => ReviewProbeMessage.Noop(),
              onRecordDecision: () => ReviewProbeMessage.Noop(),
              posts: [
                {
                  dayOfWeek: "Thu",
                  draftPreservedOnFailure: false,
                  failureReason: null,
                  firstComment: "",
                  id: "post_rev_4",
                  instagramFormat: "feed",
                  linkedAdCampaignId: null,
                  liveVerified: false,
                  liveVerifiedNote: null,
                  mediaIds: ["media_1"],
                  platforms: ["bluesky"],
                  preservedParts: {
                    tail: [
                      { mediaIds: ["media_2"], text: "Review part 2" },
                      { mediaIds: [], text: "Review part 3" },
                      { mediaIds: ["media_3"], text: "Review part 4" },
                    ],
                  },
                  scheduledAt: null,
                  scheduledAtLabel: "Draft",
                  sortOrder: 1,
                  status: "inReview",
                  text: "Review part 1",
                  threadFollowUp: "Review part 2",
                  tiktokMode: "directPost",
                  title: "Review 4-part thread",
                  xOverrideText: "",
                },
              ],
              reviewerName: "Alex",
              token: "rev_tok_4",
              title: "Northstar",
            }),
        });

        const { html: reviewHtml } = yield* HtmlServer.renderToHtml(ReviewProbe, {});
        assert.include(reviewHtml, "Review part 1");
        assert.include(reviewHtml, "Review part 2");
        assert.include(reviewHtml, "Review part 3");
        assert.include(reviewHtml, "Review part 4");
        assert.include(reviewHtml, "Self-reply · 4/4");
        assert.include(reviewHtml, "slide-2.png");
        assert.include(reviewHtml, "slide-3.png");
      }),
  );

  // 7. Opus review regression 1 & 2: Remove links for X and Move link to self-reply keep shared part 2 intact
  //    when X has a 1-part override alongside Threads or Bluesky.
  it.effect(
    "keeps shared part 2 and its media intact on Threads and Bluesky after RemovedXLinksForCloud and MovedXLinkToSelfReply",
    () =>
      Effect.gen(function* () {
        const connectionsWithThreads: readonly SampleConnection[] = [
          ...testConnections,
          {
            expiresInDays: 30,
            handle: "@northstar.threads",
            health: "connected",
            id: "sa_threads_1",
            name: "Northstar Threads",
            platform: "threads",
            xAnalyticsOptIn: false,
          },
        ];

        const sharedThreeParts: readonly PreservedPostPart[] = [
          { mediaIds: ["media_1"], text: "Shared part 1 announcement" },
          {
            altTextByMediaId: { media_2: "Threads slide 2 alt" },
            mediaIds: ["media_2"],
            text: "Shared part 2 with media",
          },
          { mediaIds: [], text: "Shared part 3 closing" },
        ];

        const xOnePartWithLink: readonly PreservedPostPart[] = [
          { mediaIds: ["media_1"], text: "Short X hook https://peal.social/docs" },
        ];

        // Case A: X (1-part override with link) + Threads (3 shared parts with media on part 2) -> RemovedXLinksForCloud
        const [xThreadsPost] = mapDomainPostsViewToSamplePosts(
          {
            post_x_threads: {
              parts: sharedThreeParts,
              previewText: "Shared part 1 announcement",
              scheduledAt: null,
              status: "draft",
              targets: [
                {
                  overrideParts: xOnePartWithLink,
                  platform: "x",
                  socialAccountId: "sa_x_1",
                  targetId: "tgt_x_1",
                },
                {
                  platform: "threads",
                  socialAccountId: "sa_threads_1",
                  targetId: "tgt_threads_1",
                },
              ],
              title: "X 1-part + Threads 3-part",
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(xThreadsPost);
        assert.equal(xThreadsPost.xThreadFollowUpOverride, "");

        const snapshot = makeInitialWorkspaceSnapshot();
        const baseWs = snapshot.workspaces[0];
        assert.isDefined(baseWs);

        const threadsWs = {
          ...baseWs,
          connections: [...connectionsWithThreads],
          posts: [xThreadsPost, ...baseWs.posts],
        };
        const removeStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: threadsWs.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${threadsWs.slug}/publish`)));
        removeStory.loaded("persistedWorkspace", snapshot);
        removeStory.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: false,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya",
            oauthProviders: null,
            sessionEpoch: removeStory.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_1",
            workspaces: [threadsWs],
          }),
        );
        removeStory.loaded("persistedWorkspace", removeStory.model.snapshot);
        removeStory.send(AppMessage.OpenedPostInComposer({ postId: xThreadsPost.id }));
        removeStory.resolve(
          AppNavigation.PublishPost.push({
            params: { postId: xThreadsPost.id, workspace: threadsWs.slug },
          }),
          "navigated",
        );
        removeStory.send(AppMessage.RemovedXLinksForCloud());

        const draftAfterRemove = removeStory.model.composerDraft;
        assert.equal(draftAfterRemove.threadFollowUp, "Shared part 2 with media");
        assert.equal(draftAfterRemove.xOverrideText, "Short X hook");
        assert.equal(draftAfterRemove.xThreadFollowUpOverride, "");

        const removeCalls: CapturedRpcCall[] = [];
        const removeRes = yield* Effect.promise(() =>
          withMockLiveFetch(makeRpcCaptureFetch(removeCalls), () =>
            savePostRpc({
              altTextByMediaId: xThreadsPost.altTextByMediaId,
              connections: connectionsWithThreads,
              editingPostId: draftAfterRemove.editingPostId,
              existingTargetIdByKey: xThreadsPost.targetIdByKey,
              firstComment: draftAfterRemove.firstComment,
              instagramFormat: draftAfterRemove.instagramFormat,
              mediaIds: draftAfterRemove.mediaIds,
              mode: "draft",
              platforms: draftAfterRemove.platforms,
              preservedParts: draftAfterRemove.preservedParts,
              scheduledAt: null,
              text: draftAfterRemove.text,
              threadFollowUp: draftAfterRemove.threadFollowUp,
              tiktokMode: draftAfterRemove.tiktokMode,
              timeZone: "UTC",
              title: draftAfterRemove.title,
              workspaceId: "ws_northstar",
              xOverrideText: draftAfterRemove.xOverrideText,
              xThreadFollowUpOverride: draftAfterRemove.xThreadFollowUpOverride ?? null,
            }),
          ),
        );
        assert.isTrue(removeRes.ok);
        const removeSaved = decodeWirePostPayload(removeCalls[0]?.payloadJson ?? "{}");
        assert.deepStrictEqual(removeSaved.parts.map(normalizePart), [
          { mediaIds: ["media_1"], text: "Shared part 1 announcement" },
          {
            altTextByMediaId: { media_2: "Threads slide 2 alt" },
            mediaIds: ["media_2"],
            text: "Shared part 2 with media",
          },
          { mediaIds: [], text: "Shared part 3 closing" },
        ]);
        const removeXTarget = removeSaved.targets.find((item) => item.platform === "x");
        assert.deepStrictEqual(removeXTarget?.overrideParts?.map(normalizePart), [
          { mediaIds: ["media_1"], text: "Short X hook" },
        ]);

        // Case B: X (1-part override with link) + Bluesky (3 shared parts with media on part 2) -> MovedXLinkToSelfReply
        const [xBskyPost] = mapDomainPostsViewToSamplePosts(
          {
            post_x_bsky_move: {
              parts: sharedThreeParts,
              previewText: "Shared part 1 announcement",
              scheduledAt: null,
              status: "draft",
              targets: [
                {
                  overrideParts: xOnePartWithLink,
                  platform: "x",
                  socialAccountId: "sa_x_1",
                  targetId: "tgt_x_1",
                },
                {
                  platform: "bluesky",
                  socialAccountId: "sa_bsky_1",
                  targetId: "tgt_bsky_1",
                },
              ],
              title: "X 1-part + Bluesky 3-part",
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(xBskyPost);

        const bskyWs = {
          ...baseWs,
          connections: [...testConnections],
          posts: [xBskyPost, ...baseWs.posts],
        };
        const moveStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: bskyWs.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${bskyWs.slug}/publish`)));
        moveStory.loaded("persistedWorkspace", snapshot);
        moveStory.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: false,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya",
            oauthProviders: null,
            sessionEpoch: moveStory.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_1",
            workspaces: [bskyWs],
          }),
        );
        moveStory.loaded("persistedWorkspace", moveStory.model.snapshot);
        moveStory.send(AppMessage.OpenedPostInComposer({ postId: xBskyPost.id }));
        moveStory.resolve(
          AppNavigation.PublishPost.push({
            params: { postId: xBskyPost.id, workspace: bskyWs.slug },
          }),
          "navigated",
        );
        moveStory.send(AppMessage.MovedXLinkToSelfReply());

        const draftAfterMove = moveStory.model.composerDraft;
        assert.equal(draftAfterMove.threadFollowUp, "Shared part 2 with media");
        assert.equal(draftAfterMove.xOverrideText, "Short X hook");
        assert.equal(draftAfterMove.xThreadFollowUpOverride, "Link: https://peal.social/docs");

        const moveCalls: CapturedRpcCall[] = [];
        const moveRes = yield* Effect.promise(() =>
          withMockLiveFetch(makeRpcCaptureFetch(moveCalls), () =>
            savePostRpc({
              altTextByMediaId: xBskyPost.altTextByMediaId,
              connections: testConnections,
              editingPostId: draftAfterMove.editingPostId,
              existingTargetIdByKey: xBskyPost.targetIdByKey,
              firstComment: draftAfterMove.firstComment,
              instagramFormat: draftAfterMove.instagramFormat,
              mediaIds: draftAfterMove.mediaIds,
              mode: "draft",
              platforms: draftAfterMove.platforms,
              preservedParts: draftAfterMove.preservedParts,
              scheduledAt: null,
              text: draftAfterMove.text,
              threadFollowUp: draftAfterMove.threadFollowUp,
              tiktokMode: draftAfterMove.tiktokMode,
              timeZone: "UTC",
              title: draftAfterMove.title,
              workspaceId: "ws_northstar",
              xOverrideText: draftAfterMove.xOverrideText,
              xThreadFollowUpOverride: draftAfterMove.xThreadFollowUpOverride ?? null,
            }),
          ),
        );
        assert.isTrue(moveRes.ok);
        const moveSaved = decodeWirePostPayload(moveCalls[0]?.payloadJson ?? "{}");
        assert.deepStrictEqual(moveSaved.parts.map(normalizePart), [
          { mediaIds: ["media_1"], text: "Shared part 1 announcement" },
          {
            altTextByMediaId: { media_2: "Threads slide 2 alt" },
            mediaIds: ["media_2"],
            text: "Shared part 2 with media",
          },
          { mediaIds: [], text: "Shared part 3 closing" },
        ]);
        const moveXTarget = moveSaved.targets.find((item) => item.platform === "x");
        assert.deepStrictEqual(moveXTarget?.overrideParts?.map(normalizePart), [
          { mediaIds: ["media_1"], text: "Short X hook" },
          { mediaIds: [], text: "Link: https://peal.social/docs" },
        ]);
      }),
  );

  // 8. Opus review regression 3: multi-account Bluesky (1-of-2 and 2-of-2 own versions) validation & notices.
  it.effect(
    "validates both shared and own-version content and renders accurate notices for 1-of-2 and 2-of-2 Bluesky accounts",
    () =>
      Effect.gen(function* () {
        const twoBlueskyConnections: readonly SampleConnection[] = [
          {
            expiresInDays: 30,
            handle: "@northstar.bsky.social",
            health: "connected",
            id: "sa_bsky_1",
            name: "Northstar Main",
            platform: "bluesky",
            xAnalyticsOptIn: false,
          },
          {
            expiresInDays: 30,
            handle: "@northstar-eu.bsky.social",
            health: "connected",
            id: "sa_bsky_2",
            name: "Northstar EU",
            platform: "bluesky",
            xAnalyticsOptIn: false,
          },
        ];

        const overLimitText = "b".repeat(320);

        // Case 1: 1-of-2 Bluesky accounts has a short own version; account 2 publishes the over-limit shared text.
        const [oneOfTwoPost] = mapDomainPostsViewToSamplePosts(
          {
            post_bsky_1of2: {
              parts: [{ mediaIds: [], text: overLimitText }],
              previewText: overLimitText,
              scheduledAt: null,
              status: "draft",
              targets: [
                {
                  overrideParts: [{ mediaIds: [], text: "Short EU custom version" }],
                  platform: "bluesky",
                  socialAccountId: "sa_bsky_1",
                  targetId: "tgt_bsky_1",
                },
                {
                  platform: "bluesky",
                  socialAccountId: "sa_bsky_2",
                  targetId: "tgt_bsky_2",
                },
              ],
              title: "1 of 2 Bluesky overrides",
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(oneOfTwoPost);

        const oneOfTwoDraft = postToDraft(oneOfTwoPost, "UTC");
        const oneOfTwoEval = evaluateComposerDraft(
          oneOfTwoDraft,
          testMediaAssets,
          true,
          twoBlueskyConnections,
        );
        assert.isTrue(oneOfTwoEval.hasBlockingIssues);
        const oneOfTwoBsky = oneOfTwoEval.platformValidations.find(
          (entry) => entry.platform === "bluesky",
        );
        assert.isDefined(oneOfTwoBsky);
        assert.equal(oneOfTwoBsky.length, 320);
        assert.isTrue(oneOfTwoBsky.issues.some((issue) => issue.code === "text_too_long"));

        const oneOfTwoScene = yield* HtmlScene.make(
          makeComposerSceneComponent(oneOfTwoPost, true, twoBlueskyConnections),
          {},
        );
        oneOfTwoScene.expect(Locator.text("1 Bluesky account has its own version")).toExist();
        oneOfTwoScene
          .expect(
            Locator.text(
              "It was set through the API or MCP. Changes to the text or media here apply only to your other Bluesky account.",
            ),
          )
          .toExist();

        // Case 2: 2-of-2 Bluesky accounts both have own versions.
        // Subcase 2a: shared text is over limit, both own versions are valid -> NOT blocked!
        const [twoOfTwoValidPost] = mapDomainPostsViewToSamplePosts(
          {
            post_bsky_2of2_ok: {
              parts: [{ mediaIds: [], text: overLimitText }],
              previewText: overLimitText,
              scheduledAt: null,
              status: "draft",
              targets: [
                {
                  overrideParts: [{ mediaIds: [], text: "Main Bluesky copy" }],
                  platform: "bluesky",
                  socialAccountId: "sa_bsky_1",
                  targetId: "tgt_bsky_1",
                },
                {
                  overrideParts: [{ mediaIds: [], text: "EU Bluesky copy" }],
                  platform: "bluesky",
                  socialAccountId: "sa_bsky_2",
                  targetId: "tgt_bsky_2",
                },
              ],
              title: "2 of 2 Bluesky valid overrides",
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(twoOfTwoValidPost);

        const twoOfTwoValidEval = evaluateComposerDraft(
          postToDraft(twoOfTwoValidPost, "UTC"),
          testMediaAssets,
          true,
          twoBlueskyConnections,
        );
        assert.isFalse(twoOfTwoValidEval.hasBlockingIssues);

        // Subcase 2b: account 2's own version exceeds 300 graphemes -> blocked, and notice is shown!
        const [twoOfTwoBadPost] = mapDomainPostsViewToSamplePosts(
          {
            post_bsky_2of2_bad: {
              parts: [{ mediaIds: [], text: "Short shared copy" }],
              previewText: "Short shared copy",
              scheduledAt: null,
              status: "draft",
              targets: [
                {
                  overrideParts: [{ mediaIds: [], text: "Main Bluesky copy" }],
                  platform: "bluesky",
                  socialAccountId: "sa_bsky_1",
                  targetId: "tgt_bsky_1",
                },
                {
                  overrideParts: [
                    { mediaIds: [], text: overLimitText },
                    { mediaIds: [], text: "EU reply" },
                    { mediaIds: [], text: overLimitText },
                  ],
                  platform: "bluesky",
                  socialAccountId: "sa_bsky_2",
                  targetId: "tgt_bsky_2",
                },
              ],
              title: "2 of 2 Bluesky over limit",
            },
          },
          [],
          "UTC",
        );
        assert.isDefined(twoOfTwoBadPost);

        const twoOfTwoBadEval = evaluateComposerDraft(
          postToDraft(twoOfTwoBadPost, "UTC"),
          testMediaAssets,
          true,
          twoBlueskyConnections,
        );
        assert.isTrue(twoOfTwoBadEval.hasBlockingIssues);
        const twoOfTwoBsky = twoOfTwoBadEval.platformValidations.find(
          (entry) => entry.platform === "bluesky",
        );
        assert.isDefined(twoOfTwoBsky);
        assert.equal(twoOfTwoBsky.length, 320);
        assert.isTrue(twoOfTwoBsky.issues.some((issue) => issue.code === "text_too_long"));
        assert.isTrue(twoOfTwoBsky.issues.some((issue) => issue.code === "trailing_part_too_long"));

        const twoOfTwoScene = yield* HtmlScene.make(
          makeComposerSceneComponent(twoOfTwoBadPost, true, twoBlueskyConnections),
          {},
        );
        twoOfTwoScene.expect(Locator.text("2 Bluesky accounts have their own versions")).toExist();
        twoOfTwoScene
          .expect(
            Locator.text(
              "They were set through the API or MCP. Changes to the text or media here do not apply to them.",
            ),
          )
          .toExist();
      }),
  );

  // 9. Several X accounts: each keeps the exact parts it was loaded with.
  propTest(
    "keeps each X account's exact parts when a post with 2 or 3 X accounts is saved without edits",
    property(
      gen.record({
        sharedParts: makePartsGen("shared"),
        x3Targeted: gen.bool(),
        x2SameAsX1: gen.bool(),
        x1Override: gen.option(makePartsGen("x1")),
        x2Override: gen.option(makePartsGen("x2")),
        x3Override: gen.option(makePartsGen("x3")),
      }),
      async ({ sharedParts, x1Override, x2Override, x2SameAsX1, x3Override, x3Targeted }) => {
        const versions = [
          x1Override,
          x2SameAsX1 ? x1Override : x2Override,
          ...(x3Targeted ? [x3Override] : []),
        ];
        const post = mapXPost(sharedParts, versions);
        const { effectiveByAccount } = await saveDraftParts(post, xAccounts);

        assert.deepStrictEqual(
          effectiveByAccount,
          Object.fromEntries(
            versions.map((version, index) => [
              `x${String(index + 1)}`,
              (version ?? sharedParts).map(normalizePart),
            ]),
          ),
        );
      },
    ),
  );

  it("does not leak O3 to the X account that uses the shared thread", async () => {
    const shared = [textPart("S1"), textPart("S2")];
    const own = [textPart("O1"), textPart("O2"), textPart("O3")];

    for (const versions of [
      [null, own],
      [own, null],
    ]) {
      const { draft, effectiveByAccount, saved } = await saveDraftParts(
        mapXPost(shared, versions),
        xAccounts,
      );
      assert.equal(draft.xOverrideText, "");
      assert.deepStrictEqual(effectiveByAccount, {
        x1: [...(versions[0] ?? shared)],
        x2: [...(versions[1] ?? shared)],
      });
      assert.deepStrictEqual(saved.parts.map(normalizePart), shared);
      const sharedTarget = saved.targets[versions[0] === null ? 0 : 1];
      assert.isUndefined(sharedTarget?.overrideParts);
    }
  });

  it("applies composer edits only to X accounts without their own version", async () => {
    const shared = [textPart("S1"), textPart("S2")];
    const own = [textPart("O1"), textPart("O2"), textPart("O3")];

    const mixed = await saveDraftParts(mapXPost(shared, [null, own, null]), xAccounts, {
      threadFollowUp: "S2 edited",
      xOverrideText: "Short hook",
    });
    assert.deepStrictEqual(mixed.effectiveByAccount, {
      x1: [textPart("Short hook"), textPart("S2 edited")],
      x2: own,
      x3: [textPart("Short hook"), textPart("S2 edited")],
    });

    // The version typed in the composer stays editable when the saved post is opened again.
    const reopened = mapXPost(shared, [[textPart("Short hook"), textPart("S2")], own]);
    assert.equal(reopened.xOverrideText, "Short hook");
    const again = await saveDraftParts(reopened, xAccounts, { xOverrideText: "Shorter" });
    assert.deepStrictEqual(again.effectiveByAccount, {
      x1: [textPart("Shorter"), textPart("S2")],
      x2: own,
    });

    // Identical versions on every X account are one version, edited in one place.
    const uniform = mapXPost(shared, [own, own]);
    assert.isUndefined(uniform.preservedParts?.overridePartsByTargetKey);
    const uniformSaved = await saveDraftParts(uniform, xAccounts, { xOverrideText: "Both" });
    assert.deepStrictEqual(uniformSaved.effectiveByAccount, {
      x1: [textPart("Both"), textPart("O2"), textPart("O3")],
      x2: [textPart("Both"), textPart("O2"), textPart("O3")],
    });
  });

  propTest(
    "reports the same X accounts and versions as the save path sends",
    property(
      gen.record({
        connected: gen.array(gen.bool(), { maxLength: 3, minLength: 3 }),
        sharedParts: makePartsGen("shared"),
        x1Override: gen.option(makePartsGen("x1")),
        x2Override: gen.option(makePartsGen("x2")),
      }),
      async ({ connected, sharedParts, x1Override, x2Override }) => {
        const connections = xAccounts.filter((_item, index) => connected[index] === true);
        if (Array.isReadonlyArrayEmpty(connections)) {
          return;
        }
        const post = mapXPost(sharedParts, [x1Override, x2Override]);
        const { draft, saved } = await saveDraftParts(post, connections);
        const summary = platformVersionSummary({
          connections,
          platform: "x",
          preserved: draft.preservedParts,
          targetFirstComments: draft.targetFirstComments,
          targetIdByKey: draft.targetIdByKey,
        });

        assert.deepStrictEqual(
          [
            ...summary.ownVersions.map((own) => own.accountId),
            ...summary.sharedAccountIds,
          ].toSorted(),
          saved.targets.map((target) => target.socialAccountId ?? "").toSorted(),
        );
        for (const own of summary.ownVersions) {
          const target = saved.targets.find((item) => item.socialAccountId === own.accountId);
          assert.deepStrictEqual(
            target?.overrideParts?.map(normalizePart),
            own.parts.map(normalizePart),
          );
        }
      },
    ),
  );

  it.effect("names the account whose content the preview shows", () =>
    Effect.gen(function* () {
      const shared = [textPart("Shared copy")];
      const own = [textPart("Own copy")];

      // x1 is connected first but has its own version, so the shared preview belongs to x2.
      const mixedScene = yield* HtmlScene.make(
        makeComposerSceneComponent(mapXPost(shared, [own, null]), true, xAccounts),
        {},
      );
      mixedScene.expect(Locator.text("South X")).toExist();
      mixedScene.expect(Locator.text("North X", { exact: false })).toBeAbsent();
      mixedScene.expect(Locator.text("Own copy")).toExist();

      // x1 is not a target of this post at all.
      const [secondOnly] = mapDomainPostsViewToSamplePosts({
        post_x2: {
          parts: shared,
          previewText: "Shared copy",
          scheduledAt: null,
          status: "draft",
          targets: [{ platform: "x", socialAccountId: "x2", targetId: "tgt_x2" }],
          title: "Second account only",
        },
      });
      assert.isDefined(secondOnly);
      const secondScene = yield* HtmlScene.make(
        makeComposerSceneComponent(secondOnly, true, xAccounts),
        {},
      );
      secondScene.expect(Locator.text("South X")).toExist();

      // Every account has its own version: the preview shows the first one, under its own name.
      const allOwnScene = yield* HtmlScene.make(
        makeComposerSceneComponent(
          mapXPost(shared, [
            [{ mediaIds: ["media_1"], text: "Own with media" }],
            [{ mediaIds: ["media_2"], text: "Other with media" }],
          ]),
          true,
          xAccounts,
        ),
        {},
      );
      allOwnScene.expect(Locator.text("North X")).toExist();
      allOwnScene.expect(Locator.text("Own with media")).toExist();
      // The other account's version is listed under the preview.
      allOwnScene.expect(Locator.text("Other with media")).toExist();
      allOwnScene.expect(HtmlLocator.role("textbox", { name: "X override" })).toBeAbsent();
    }),
  );

  it.effect("words the notices for 3 accounts and for a post where only X has more parts", () =>
    Effect.gen(function* () {
      const shared = [textPart("Shared copy")];
      const own = [textPart("Own copy")];

      const oneOfThreeScene = yield* HtmlScene.make(
        makeComposerSceneComponent(mapXPost(shared, [null, own, null]), true, xAccounts),
        {},
      );
      oneOfThreeScene.expect(Locator.text("1 X account has its own version")).toExist();
      oneOfThreeScene
        .expect(
          Locator.text(
            "It was set through the API or MCP. Changes to the text or media here apply only to your other X accounts.",
          ),
        )
        .toExist();

      const onlyXHasMoreScene = yield* HtmlScene.make(
        makeComposerSceneComponent(
          mapXPost(
            [textPart("S1"), textPart("S2")],
            [[textPart("O1"), textPart("O2"), textPart("O3")]],
          ),
          true,
          xAccounts,
        ),
        {},
      );
      onlyXHasMoreScene.expect(Locator.text("X: 1 more part is kept")).toExist();
      onlyXHasMoreScene.expect(HtmlLocator.role("textbox", { name: "Self-reply (2/2)" })).toExist();
    }),
  );

  it("checks links in an X account's own version, which the X fields cannot remove", () => {
    const shared = [textPart("Shared copy")];
    const own = [textPart("Read https://peal.social/docs"), textPart("Reply")];
    const draft = postToDraft(mapXPost(shared, [null, own]), "UTC");

    const cloud = evaluateComposerDraft(draft, testMediaAssets, true, xAccounts);
    assert.isTrue(cloud.hasBlockingIssues);
    assert.isFalse(cloud.xHasLink);
    assert.deepStrictEqual(
      cloud.platformValidations[0]?.issues.map((issue) => issue.message),
      ["Part 1 contains a link, and X posts can't have links. Edit it through the API or MCP."],
    );

    const byo = evaluateComposerDraft(draft, testMediaAssets, false, xAccounts);
    assert.isTrue(byo.xHasLink);
    assert.isFalse(byo.xMainHasLink);
    assert.isTrue(byo.xLinkBlocked);
    assert.isFalse(
      evaluateComposerDraft(
        { ...draft, xLinkCapConfirmed: true },
        testMediaAssets,
        false,
        xAccounts,
      ).hasBlockingIssues,
    );
  });
});
