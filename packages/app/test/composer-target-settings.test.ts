import { assert, describe, it } from "@effect/vitest";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { mapDomainPostsViewToSamplePosts, savePostRpc } from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  HydrateWorkspaceCommand,
  LoadTikTokCreatorInfoCommand,
  SavePostCommand,
  SearchThreadsPlacesCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation, postToDraft, withEditedAltText } from "../src/app/AppHelpers.ts";
import {
  isComposerContentDirty,
  resolveActiveTikTokCreatorInfo,
  threadsPlaceSearch,
} from "../src/app/handlers/shared.ts";
import type { ComposerDraft } from "../src/features/composer/ComposerView.ts";
import { composerView } from "../src/features/composer/ComposerView.ts";
import {
  makeAppPersistenceLayer,
  readWorkspaceLocalMeta,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import { withSavedAccounts } from "../src/state/TargetAccounts.ts";
import { targetOptionsToSave } from "../src/state/TargetSettings.ts";
import type { SampleConnection, SampleMediaAsset, SamplePost } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser } from "./live-browser.ts";

type Settings = Readonly<Record<string, TargetOptions | undefined>>;

const platformOf = (accountId: string): TargetOptions["platform"] => {
  const platform = (
    [
      ["fb_", "facebook"],
      ["ig_", "instagram"],
      ["li_", "linkedin"],
      ["th_", "threads"],
      ["tt_", "tiktok"],
      ["x_", "x"],
      ["yt_", "youtube"],
    ] as const
  ).find(([prefix]) => accountId.startsWith(prefix))?.[1];
  assert.isDefined(platform);

  return platform;
};

const connection = (id: string): SampleConnection => ({
  expiresInDays: null,
  handle: `@${id}`,
  health: "connected",
  id,
  name: `Account ${id}`,
  platform: platformOf(id),
  xAnalyticsOptIn: false,
});

const connectionsOf = (settings: Settings) => Object.keys(settings).map(connection);

const loadPost = (settings: Settings, status = "approved"): SamplePost => {
  const [post] = mapDomainPostsViewToSamplePosts({
    post_1: {
      parts: [{ mediaIds: [], text: "Launch day" }],
      previewText: "Launch day",
      revision: 3,
      scheduledAt: null,
      status,
      targets: Object.entries(settings).map(([accountId, options]) => ({
        ...(options !== undefined ? { options } : {}),
        platform: platformOf(accountId),
        socialAccountId: accountId,
        targetId: `tgt_${accountId}`,
      })),
      title: "Launch",
    },
  });
  assert.isDefined(post);

  return post;
};

const WireRequest = Schema.Struct({
  _tag: Schema.String,
  id: Schema.Union([Schema.String, Schema.Finite]),
  payload: Schema.Unknown,
  tag: Schema.String,
});

const WireSave = Schema.Struct({
  input: Schema.Struct({
    parts: Schema.optional(
      Schema.Array(
        Schema.Struct({
          altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
        }),
      ),
    ),
    revision: Schema.optional(Schema.Finite),
    targets: Schema.optional(
      Schema.Array(
        Schema.Struct({
          firstComment: Schema.optional(Schema.String),
          options: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
          overrideParts: Schema.optional(Schema.Array(Schema.Struct({ text: Schema.String }))),
          socialAccountId: Schema.String,
        }),
      ),
    ),
  }),
});

/** Runs a save against a server that accepts everything, and returns the commands it received. */
const sentBy = async (
  save: () => ReturnType<typeof savePostRpc>,
): Promise<ReadonlyArray<{ readonly input: (typeof WireSave.Type)["input"]; tag: string }>> => {
  const sent: Array<{ input: (typeof WireSave.Type)["input"]; tag: string }> = [];
  const originalFetch = globalThis.fetch;
  const handler = async (_input: string | URL | Request, init?: RequestInit) => {
    const body = await new Response(init?.body).text();
    const replies = body
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .flatMap((line): unknown[] => {
        const parsed: unknown = JSON.parse(line);

        return Array.isArray(parsed) ? parsed : [parsed];
      })
      .flatMap((item) => {
        const maybeRequest = Schema.decodeUnknownOption(WireRequest)(item);
        if (maybeRequest._tag === "None" || maybeRequest.value._tag !== "Request") {
          return [];
        }
        const { id, payload, tag } = maybeRequest.value;
        const maybeSave = Schema.decodeUnknownOption(WireSave)(payload);
        const { input } =
          maybeSave._tag === "Some"
            ? maybeSave.value
            : Schema.decodeUnknownSync(WireSave)({ input: payload });
        sent.push({ input, tag: tag.split(".").at(-1) ?? tag });
        const updated = tag.includes("UpdatePost") ? { revision: 4 } : null;
        const reply = tag.includes("CreatePost") ? { postId: "post_2" } : updated;

        return [
          JSON.stringify({
            _tag: "Exit",
            exit: {
              _tag: "Success",
              value: {
                commandId: "cmd_ok",
                commits: [{ stream: "post", version: 2 }],
                reply,
                stream: "post",
                version: 2,
              },
            },
            requestId: id,
          }),
        ];
      });

    return new Response(`${replies.join("\n")}\n`, {
      headers: { "content-type": "application/ndjson" },
    });
  };
  globalThis.fetch = Object.assign(handler, { preconnect: () => undefined });
  resetRuntimeConfig();
  try {
    const result = await Effect.runPromise(
      liveBrowser("/northstar/publish").pipe(Effect.andThen(Effect.promise(save)), Effect.scoped),
    );
    assert.isTrue(result.ok);
  } finally {
    globalThis.fetch = originalFetch;
    resetRuntimeConfig();
  }

  return sent;
};

const saveInput = (
  post: SamplePost,
  connections: readonly SampleConnection[],
  edit: Partial<ComposerDraft> = {},
) => {
  const draft = { ...postToDraft(post, "UTC"), ...edit };

  return {
    ...draft,
    connections,
    existingTargetIdByKey: post.targetIdByKey,
    mode: "draft" as const,
    scheduledAt: null,
    timeZone: "UTC",
    workspaceId: "ws_northstar",
    xThreadFollowUpOverride: draft.xThreadFollowUpOverride ?? null,
  };
};

/** The options each account is saved with after `edit` in the composer. */
const savedOptions = async (
  settings: Settings,
  edit: Partial<ComposerDraft> = {},
  connections = connectionsOf(settings),
) => {
  const sent = await sentBy(() => savePostRpc(saveInput(loadPost(settings), connections, edit)));
  const update = sent.find(({ tag }) => tag === "UpdatePost");
  assert.isDefined(update);

  return Object.fromEntries(
    (update.input.targets ?? []).map((target) => [target.socialAccountId, target.options]),
  );
};

const approved = {
  fb_1: { format: "story", platform: "facebook" },
  ig_1: { collaborators: ["partner"], platform: "instagram" },
  li_1: { platform: "linkedin", visibility: "connections" },
  tt_1: { aiGenerated: true, platform: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE" },
  tt_2: { disableComment: false, platform: "tiktok", privacyLevel: "SELF_ONLY" },
  x_1: { madeWithAi: true, paidPartnership: true, platform: "x", replySettings: "following" },
  yt_1: { platform: "youtube", privacy: "public", title: "Channel one" },
  yt_2: {
    containsSyntheticMedia: true,
    platform: "youtube",
    privacy: "private",
    tags: ["launch"],
    title: "Channel two",
  },
} satisfies Settings;

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

const noop = () => ProbeMessage.Noop();

const composerOf = (
  post: SamplePost,
  connections: readonly SampleConnection[],
  mediaAssets: readonly SampleMediaAsset[] = [],
) =>
  Html.component({
    message: ProbeMessage,
    model: Schema.Null,
    name: "ComposerSettingsProbe",
  }).make({
    init: ($) => $.set(null),
    update: { Noop: ($) => $.model },
    view: (h) =>
      composerView(h, {
        connections,
        draft: postToDraft(post, "UTC"),
        mediaAssets,
        onChangeFirstComment: noop,
        onChangeInstagramFormat: noop,
        onChangeScheduledAt: noop,
        onChangeText: noop,
        onChangeThreadFollowUp: noop,
        onChangeTiktokMode: noop,
        onChangeTiktokOptions: noop,
        onChangeTitle: noop,
        onChangeXOverride: noop,
        onMoveXLinkToReply: noop(),
        onRemoveXLinksForCloud: noop(),
        onSaveDraft: noop(),
        onSchedulePost: noop(),
        onSelectPreviewPlatform: noop,
        onSubmitForReview: noop(),
        onToggleMedia: noop,
        onTogglePlatform: noop,
        onToggleXLinkCapConfirmed: noop,
        previewPlatform: null,
        timeZone: "UTC",
        xLinkPostsBlockedOnCloud: false,
      }),
  });

/** Duplicating an open post goes back to the list, where the copy is. */
const backToPublish = AppNavigation.Publish.push({
  params: { workspace: "northstar" },
  search: { view: "list" },
});

describe("network settings of a saved post", () => {
  it("stay as they were for every account when only the text changes", async () => {
    assert.deepStrictEqual(await savedOptions(approved, { text: "Launch day!" }), { ...approved });
  });

  it("change only for the accounts that had the value the composer showed", async () => {
    const saved = await savedOptions(approved, {
      tiktokOptions: { privacyLevel: "MUTUAL_FOLLOW_FRIENDS" },
      youtubeOptions: { madeForKids: true, privacy: "unlisted" },
    });

    assert.deepStrictEqual(saved, {
      ...approved,
      tt_1: { ...approved.tt_1, privacyLevel: "MUTUAL_FOLLOW_FRIENDS" },
      yt_1: { ...approved.yt_1, madeForKids: true, privacy: "unlisted" },
      yt_2: { ...approved.yt_2, madeForKids: true },
    });
  });

  it("carry the title of a TikTok photo post, and drop it when it is cleared", async () => {
    const settings = {
      tt_1: { ...approved.tt_1, photoTitle: "Launch" },
    } satisfies Settings;
    const shown = { privacyLevel: "PUBLIC_TO_EVERYONE" } as const;

    assert.deepStrictEqual(await savedOptions(settings, { text: "Edited" }), settings);
    assert.deepStrictEqual(
      await savedOptions(settings, { tiktokOptions: { ...shown, photoTitle: " Day one " } }),
      { tt_1: { ...settings.tt_1, photoTitle: "Day one" } },
    );
    assert.deepStrictEqual(
      await savedOptions(settings, { tiktokOptions: { ...shown, photoTitle: "" } }),
      { tt_1: approved.tt_1 },
    );
  });

  it("carry a place on Threads, and drop it when it is removed", async () => {
    const settings = {
      th_1: { locationId: "110", platform: "threads", topicTag: "Travel" },
    } satisfies Settings;
    const place = { locationId: "220", locationName: "Eiffel Tower" };

    assert.deepStrictEqual(await savedOptions(settings, { text: "Edited" }), settings);
    assert.deepStrictEqual(await savedOptions(settings, { threadsOptions: place }), {
      th_1: { locationId: "220", platform: "threads", topicTag: "Travel" },
    });
    assert.deepStrictEqual(await savedOptions(settings, { threadsOptions: {} }), {
      th_1: { platform: "threads", topicTag: "Travel" },
    });
    assert.deepStrictEqual(await savedOptions({ th_1: undefined }, { threadsOptions: place }), {
      th_1: { locationId: "220", platform: "threads" },
    });
  });

  it("lose what a new format can't have, and nothing else", async () => {
    const settings = {
      ig_1: {
        collaborators: ["partner"],
        platform: "instagram",
        shareToFeed: false,
        trialReel: "manual",
      },
    } satisfies Settings;

    assert.deepStrictEqual(await savedOptions(settings, { instagramFormat: "story" }), {
      ig_1: { format: "story", platform: "instagram", shareToFeed: false },
    });
    assert.deepStrictEqual(await savedOptions(settings, { text: "Edited" }), settings);
  });

  it("follow the composer for an account that had no settings, and never another account's", async () => {
    const settings = {
      yt_1: { platform: "youtube", privacy: "private" },
      yt_2: undefined,
    } satisfies Settings;

    assert.deepStrictEqual(await savedOptions(settings, { text: "Edited" }), {
      yt_1: { platform: "youtube", privacy: "private" },
      yt_2: undefined,
    });
    assert.deepStrictEqual(await savedOptions(settings, { title: "New title" }), {
      yt_1: { platform: "youtube", privacy: "private", title: "New title" },
      yt_2: { platform: "youtube", title: "New title" },
    });
    // A public default and an explicit `public` are the same setting.
    assert.deepStrictEqual(
      await savedOptions(
        { yt_1: undefined, yt_2: { platform: "youtube", privacy: "public" } },
        { youtubeOptions: { privacy: "private" } },
      ),
      {
        yt_1: { platform: "youtube", privacy: "private" },
        yt_2: { platform: "youtube", privacy: "private" },
      },
    );
  });

  it("can be cleared or switched in the composer", async () => {
    const settings = {
      ig_1: { audioName: "Launch", format: "story", platform: "instagram" },
      tt_1: approved.tt_1,
      yt_1: { platform: "youtube", privacy: "private", title: "Launch" },
    } satisfies Settings;

    assert.deepStrictEqual(
      await savedOptions(settings, {
        instagramFormat: "feed",
        tiktokMode: "draftInbox",
        title: "",
      }),
      {
        ig_1: { audioName: "Launch", format: "feed", platform: "instagram" },
        tt_1: { aiGenerated: true, deliveryMode: "draftInbox", platform: "tiktok" },
        yt_1: { platform: "youtube", privacy: "private" },
      },
    );
  });

  it("move to the account that replaces a disconnected one", async () => {
    assert.deepStrictEqual(
      await savedOptions({ li_1: approved.li_1, yt_2: approved.yt_2 }, {}, [
        connection("li_9"),
        connection("yt_9"),
      ]),
      { li_9: approved.li_1, yt_9: approved.yt_2 },
    );
  });

  it("schedules an approved revision without saving over it", async () => {
    const input = saveInput(loadPost(approved), connectionsOf(approved));
    const sent = await sentBy(() =>
      savePostRpc({ ...input, mode: "schedule", scheduledAt: "2099-01-01T10:00:00.000Z" }),
    );

    assert.deepStrictEqual(
      sent.map(({ input: { revision }, tag }) => [tag, revision]),
      [["SchedulePost", 3]],
    );
  });

  it.effect("are named in the composer when it can't change them", () =>
    Effect.gen(function* () {
      const settings = { ...approved, li_2: undefined };
      const scene = yield* HtmlScene.make(
        composerOf(loadPost(settings), connectionsOf(settings)),
        {},
      );

      scene.expect(Locator.text("Some network settings are kept")).toExist();
      const notice = Locator.text("They were set through the API or MCP.", { exact: false });
      scene.expect(notice).toHaveText(/LinkedIn \(Account li_1\): Visibility connections\. /u);
      scene.expect(notice).toHaveText(/YouTube \(Account yt_2\): [^.]*Privacy private/u);
      // The composer shows the first channel's settings itself, and `li_2` has none.
      scene.expect(notice).toHaveText(/^(?!.*(?:Privacy public|Account li_2))/u);

      const plainScene = yield* HtmlScene.make(
        composerOf(
          loadPost({ yt_1: { platform: "youtube", privacy: "private" } }),
          connectionsOf({ yt_1: undefined }),
        ),
        {},
      );
      plainScene
        .expect(Locator.text("Some network settings are kept", { exact: false }))
        .toBeAbsent();
    }).pipe(Effect.scoped),
  );
});

describe("a TikTok post in the composer", () => {
  const file = (id: string, contentType: SampleMediaAsset["contentType"]): SampleMediaAsset => ({
    altText: "",
    byteSize: 5,
    contentType,
    dimensions: "1080×1920",
    durationLabel: null,
    filename: `${id}.file`,
    id,
    publicUrl: `https://media.peal.example/${id}`,
    zeroRecompression: true,
  });

  // TikTok's content sharing guidelines, which its audit checks.
  it.effect("previews the file itself, and offers Duet and Stitch for a video only", () =>
    Effect.gen(function* () {
      const settings = { tt_1: approved.tt_1 } satisfies Settings;
      const sceneWith = (asset: SampleMediaAsset) =>
        HtmlScene.make(
          composerOf({ ...loadPost(settings), mediaIds: [asset.id] }, connectionsOf(settings), [
            asset,
          ]),
          {},
        );

      const photoScene = yield* sceneWith(file("photo", "image/jpeg"));
      photoScene.expect(Locator.attr("src", "https://media.peal.example/photo")).toExist();
      photoScene.expect(HtmlLocator.role("switch", { name: "Comment" })).toExist();
      photoScene.expect(HtmlLocator.role("switch", { name: "Duet" })).toBeAbsent();
      photoScene.expect(HtmlLocator.role("switch", { name: "Stitch" })).toBeAbsent();

      const videoScene = yield* sceneWith(file("video", "video/mp4"));
      videoScene.expect(Locator.attr("src", "https://media.peal.example/video")).toExist();
      videoScene.expect(HtmlLocator.role("switch", { name: "Duet" })).toExist();
      videoScene.expect(HtmlLocator.role("switch", { name: "Stitch" })).toExist();
    }).pipe(Effect.scoped),
  );
});

describe("an account that relies on a network's defaults", () => {
  const noticeFor = (settings: Settings, connections = connectionsOf(settings)) =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(composerOf(loadPost(settings), connections), {});
      scene.expect(Locator.text("Some network settings are kept")).toExist();

      return scene;
    });

  it.effect("is named when the composer shows another account's choice", () =>
    Effect.gen(function* () {
      const tagged = yield* noticeFor({
        yt_1: { madeForKids: true, platform: "youtube", privacy: "private" },
        yt_2: { platform: "youtube", tags: ["launch"] },
      });
      tagged
        .expect(Locator.text("YouTube (Account yt_2): Tags launch.", { exact: false }))
        .toExist();
      tagged
        .expect(Locator.text("Not set for YouTube (Account yt_2)", { exact: false }))
        .toHaveText(/default applies: Made for kids No, Privacy public\./u);

      const bare = yield* noticeFor({
        yt_1: { platform: "youtube", privacy: "private" },
        yt_2: undefined,
      });
      bare
        .expect(Locator.text("Not set for YouTube (Account yt_2)", { exact: false }))
        .toHaveText(/default applies: Privacy public\./u);

      const disclosed = yield* noticeFor({
        tt_1: {
          brandContent: true,
          commercialContent: true,
          platform: "tiktok",
          privacyLevel: "PUBLIC_TO_EVERYONE",
        },
        tt_2: undefined,
      });
      disclosed
        .expect(Locator.text("Not set for TikTok (Account tt_2)", { exact: false }))
        .toHaveText(/Brand content No, Commercial content No, Privacy level not set\./u);
    }).pipe(Effect.scoped),
  );

  it("shows what the server holds, not what this browser held before", () => {
    const [post] = mapDomainPostsViewToSamplePosts(
      {
        post_1: {
          parts: [{ mediaIds: [], text: "Launch day" }],
          previewText: "Launch day",
          scheduledAt: null,
          status: "approved",
          targets: [
            { platform: "instagram", socialAccountId: "ig_1" },
            { platform: "tiktok", socialAccountId: "tt_1" },
            { platform: "x", socialAccountId: "x_1" },
            {
              options: { platform: "youtube", tags: ["launch"] },
              platform: "youtube",
              socialAccountId: "yt_1",
            },
          ],
        },
      },
      [
        {
          ...loadPost(approved),
          instagramFormat: "story",
          tiktokMode: "draftInbox",
          tiktokOptions: { brandContent: true, commercialContent: true },
          xOverrideText: "Old X text",
          xThreadFollowUpOverride: "Old X reply",
          youtubeOptions: { madeForKids: true, privacy: "private" },
        },
      ],
    );
    assert.isDefined(post);

    assert.strictEqual(post.instagramFormat, "feed");
    assert.strictEqual(post.tiktokMode, "directPost");
    assert.isUndefined(post.tiktokOptions);
    assert.strictEqual(post.xOverrideText, "");
    assert.isUndefined(post.xThreadFollowUpOverride);
    assert.isUndefined(post.youtubeOptions);
  });

  it.effect("is not named once its account is gone", () =>
    Effect.gen(function* () {
      const settings = {
        yt_1: { platform: "youtube", privacy: "private" },
        yt_2: undefined,
      } satisfies Settings;
      const scene = yield* HtmlScene.make(composerOf(loadPost(settings), [connection("yt_1")]), {});
      scene.expect(Locator.text("Some network settings are kept", { exact: false })).toBeAbsent();
      scene.expect(Locator.text("1 YouTube account can't publish", { exact: false })).toExist();
    }).pipe(Effect.scoped),
  );
});

const creatorOf = (accountId: string) => ({
  canPost: true,
  commentDisabled: false,
  creatorNickname: `Creator ${accountId}`,
  creatorUsername: null,
  duetDisabled: false,
  maxVideoPostDurationSec: 60,
  privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
  stitchDisabled: false,
});

describe("scheduling from the composer", () => {
  const openApproved = (
    settings: Settings,
    connections = connectionsOf(settings),
    post = loadPost(settings),
    mediaAssets: readonly SampleMediaAsset[] = [],
  ) =>
    Effect.gen(function* () {
      const live = {
        ...makeEmptyWorkspaceRecord({ id: "ws_live", name: "Northstar", slug: "northstar" }),
        connections: [...connections],
        mediaAssets: [...mediaAssets],
        posts: [post],
      };
      const story = yield* Story.make(App, {
        route: AppRoute.PublishPost({ params: { postId: post.id, workspace: "northstar" } }),
      }).pipe(
        Effect.provide([
          Router.memory({ routes: AppRoute, url: `/northstar/publish/${post.id}` }),
          WorkspaceSnapshotQuery.layerSample,
          makeAppPersistenceLayer({ userId: "user_1", workspaceId: "ws_live" }),
        ]),
      );
      story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      yield* liveBrowser("/northstar/publish");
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
          workspaces: [live],
        }),
      );
      story.loaded("persistedWorkspace", story.model.snapshot);
      const tiktokId = Object.keys(settings).find((id) => id.startsWith("tt_"));
      // The audiences and limits on screen are those of the account the post goes to.
      const answerTikTok = () => {
        if (tiktokId !== undefined) {
          story.resolve(
            LoadTikTokCreatorInfoCommand.make({ socialAccountId: tiktokId, workspaceId: live.id }),
            { data: { creatorInfo: creatorOf(tiktokId) }, ok: true },
          );
        }
      };
      answerTikTok();
      story.send(AppMessage.OpenedPostInComposer({ postId: post.id }));
      story.resolve(
        AppNavigation.PublishPost.push({ params: { postId: post.id, workspace: "northstar" } }),
        "navigated",
      );
      answerTikTok();
      story.send(AppMessage.ChangedComposerScheduledAt({ value: "2099-01-01T10:00" }));

      type SaveArgs = Parameters<typeof SavePostCommand.make>[0];
      const expectedArgs = (over: Partial<SaveArgs> = {}): SaveArgs => {
        const input = saveInput(post, connections);

        return {
          connections: [...connections],
          editingPostId: post.id,
          ...(over.editingPostId === null ? {} : { existingTargetIdByKey: post.targetIdByKey }),
          instagramFormat: "feed",
          loadedSettings: input.loadedSettings,
          mediaIds: [],
          mode: "schedule",
          platforms: input.platforms,
          scheduledAt: story.model.composerDraft.scheduledAt ?? null,
          text: story.model.composerDraft.text,
          threadFollowUp: "",
          tiktokMode: "directPost",
          timeZone: live.timezone,
          title: "Launch",
          workspaceId: live.id,
          xOverrideText: "",
          xThreadFollowUpOverride: null,
          ...over,
        };
      };
      const expected = (over: Partial<SaveArgs> = {}) => SavePostCommand.make(expectedArgs(over));

      return { expected, expectedArgs, live, post, story };
    });

  const linkedIn = { li_1: approved.li_1 } satisfies Settings;

  it.effect("finds a place on Threads and gives it to every account of the post", () =>
    Effect.gen(function* () {
      const { story } = yield* openApproved({
        th_1: { platform: "threads", topicTag: "Travel" },
        th_2: undefined,
      });
      const eiffelTower = { address: "Paris, FR", id: "220", name: "Eiffel Tower" };
      const searchFor = (query: string) =>
        SearchThreadsPlacesCommand.make({ query, socialAccountId: "th_1", workspaceId: "ws_live" });

      story.send(AppMessage.SearchedThreadsPlaces());
      assert.strictEqual(threadsPlaceSearch(story.model).status, "idle");
      story.send(AppMessage.ChangedThreadsPlaceQuery({ value: " eiffel " }));
      story.send(AppMessage.SearchedThreadsPlaces());
      assert.strictEqual(threadsPlaceSearch(story.model).status, "loading");
      story.resolve(searchFor("eiffel"), { error: "Reconnect it.", ok: false, status: 409 });
      assert.deepInclude(threadsPlaceSearch(story.model), {
        error: "Reconnect it.",
        query: " eiffel ",
        status: "error",
      });

      // An answer that comes after the text changed belongs to another search.
      story.send(AppMessage.SearchedThreadsPlaces());
      story.keepPending(SearchThreadsPlacesCommand);
      story.send(AppMessage.ChangedThreadsPlaceQuery({ value: "eiffel tower" }));
      story.resolve(searchFor("eiffel"), { data: { places: [eiffelTower] }, ok: true });
      assert.deepInclude(threadsPlaceSearch(story.model), { places: [], status: "idle" });

      story.send(AppMessage.SearchedThreadsPlaces());
      story.resolve(searchFor("eiffel tower"), { data: { places: [eiffelTower] }, ok: true });
      assert.deepInclude(threadsPlaceSearch(story.model), {
        places: [eiffelTower],
        status: "loaded",
      });
      const elsewhere = { ...story.model.composerDraft, editingPostId: "post_other" };
      assert.deepInclude(threadsPlaceSearch({ ...story.model, composerDraft: elsewhere }), {
        places: [],
        query: "",
      });

      const place = { locationId: "220", locationName: "Eiffel Tower" };
      story.send(AppMessage.ChangedComposerThreadsOptions({ options: place }));
      assert.strictEqual(threadsPlaceSearch(story.model).query, "");
      const { composerBaselineDraft, composerDraft } = story.model;
      assert.isTrue(isComposerContentDirty(composerDraft, composerBaselineDraft));
      const optionsFor = (accountId: string) =>
        targetOptionsToSave({
          accountId,
          loaded: composerDraft.loadedSettings,
          platform: "threads",
          settings: composerDraft,
          usedFallbackConnection: false,
        });
      assert.deepStrictEqual(optionsFor("th_1"), {
        locationId: "220",
        platform: "threads",
        topicTag: "Travel",
      });
      assert.deepStrictEqual(optionsFor("th_2"), { locationId: "220", platform: "threads" });
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the approval only while nothing but the time changed", () =>
    Effect.gen(function* () {
      const { expected, live, post, story } = yield* openApproved(linkedIn);
      story.send(AppMessage.SavedComposerPost({ status: "scheduled" }));
      story.resolve(expected({ approvedRevision: 3 }), { data: { postId: post.id }, ok: true });
      story.resolve(
        AppNavigation.Publish.push({
          params: { workspace: "northstar" },
          search: { view: "list" },
        }),
        "navigated",
      );
      story.resolve(HydrateWorkspaceCommand, {
        error: null,
        failedSections: [],
        loadedSections: [],
        workspace: story.model.snapshot.workspaces[0] ?? live,
      });

      const saved = story.model.snapshot.workspaces[0]?.posts[0];
      assert.deepStrictEqual(saved?.targetOptionsByKey, { "linkedin:li_1": approved.li_1 });

      // The approval was for the opened version, so later saves go through the server again.
      story.send(AppMessage.OpenedPostInComposer({ postId: post.id }));
      story.resolve(
        AppNavigation.PublishPost.push({ params: { postId: post.id, workspace: "northstar" } }),
        "navigated",
      );
      story.send(AppMessage.SavedComposerPost({ status: "scheduled" }));
      story.resolve(expected(), { data: { postId: post.id }, ok: true });
      story.resolve(
        AppNavigation.Publish.push({
          params: { workspace: "northstar" },
          search: { view: "list" },
        }),
        "navigated",
      );
      story.resolve(HydrateWorkspaceCommand, {
        error: null,
        failedSections: [],
        loadedSections: [],
        workspace: live,
      });
    }).pipe(Effect.scoped),
  );

  it.effect("saves an edited post before scheduling it", () =>
    Effect.gen(function* () {
      const { expected, story } = yield* openApproved(linkedIn);
      story.send(AppMessage.ChangedComposerText({ value: "Launch day!" }));
      story.send(AppMessage.SavedComposerPost({ status: "scheduled" }));
      story.resolve(expected(), { error: "Stop here.", ok: false, status: 500 });
    }).pipe(Effect.scoped),
  );

  it.effect("saves the replacement of a disconnected account before scheduling it", () =>
    Effect.gen(function* () {
      const { expected, story } = yield* openApproved(linkedIn, [connection("li_9")]);
      story.send(AppMessage.SavedComposerPost({ status: "scheduled" }));
      story.resolve(expected(), { error: "Stop here.", ok: false, status: 500 });
    }).pipe(Effect.scoped),
  );

  it.effect("saves the same for a replaced account however often the post is saved", () =>
    Effect.gen(function* () {
      const post = {
        ...loadPost({ li_1: approved.li_1, li_2: { platform: "linkedin", visibility: "public" } }),
        preservedParts: {
          overridePartsByTargetKey: { "linkedin:li_1": [{ mediaIds: [], text: "Own version" }] },
          tail: [],
        },
        targetFirstComments: [
          { firstComment: "Own comment", platform: "linkedin" as const, socialAccountId: "li_1" },
        ],
      };
      const replacement = [connection("li_9")];
      const { expectedArgs, live, story } = yield* openApproved(linkedIn, replacement, post);
      const save = (status: "draft" | "scheduled", edit?: () => void) =>
        Effect.gen(function* () {
          const { loadedSettings, preservedParts, targetFirstComments, targetIdByKey } =
            story.model.composerDraft;
          const args = expectedArgs({
            existingTargetIdByKey: targetIdByKey,
            loadedSettings,
            preservedParts,
            targetFirstComments,
            ...(status === "draft" ? { mode: "draft" as const, scheduledAt: null } : {}),
          });
          story.send(AppMessage.SavedComposerPost({ status }));
          edit?.();
          story.resolve(SavePostCommand.make(args), { data: { postId: post.id }, ok: true });
          if (status === "scheduled" && edit === undefined) {
            story.resolve(
              AppNavigation.Publish.push({
                params: { workspace: "northstar" },
                search: { view: "list" },
              }),
              "navigated",
            );
          }
          story.resolve(HydrateWorkspaceCommand, {
            error: null,
            failedSections: [],
            loadedSections: [],
            workspace: story.model.snapshot.workspaces[0] ?? live,
          });
          const sent = yield* Effect.promise(() =>
            sentBy(() => savePostRpc({ ...args, connections: args.connections ?? [] })),
          );

          return sent.find(({ tag }) => tag === "UpdatePost")?.input.targets;
        });

      const expected = [
        {
          firstComment: "Own comment",
          options: approved.li_1,
          overrideParts: [{ text: "Own version" }],
          socialAccountId: "li_9",
        },
      ];
      const firstSave = yield* save("draft");
      assert.deepStrictEqual(firstSave, expected);
      assert.isFalse(
        isComposerContentDirty(story.model.composerDraft, story.model.composerBaselineDraft),
      );
      const typed = () => {
        story.keepPending(SavePostCommand);
        story.send(AppMessage.ChangedComposerText({ value: "Typed since" }));
      };
      const secondSave = yield* save("scheduled", typed);
      assert.deepStrictEqual(secondSave, expected);
      assert.strictEqual(story.model.composerDraft.text, "Typed since");
      const thirdSave = yield* save("scheduled");
      assert.deepStrictEqual(thirdSave, expected);
      const saved = story.model.snapshot.workspaces[0]?.posts[0];
      assert.deepStrictEqual(saved?.targetIdByKey, { "linkedin:li_9": "tgt_linkedin_li_9" });
      assert.deepStrictEqual(saved?.targetOptionsByKey, { "linkedin:li_9": approved.li_1 });
    }).pipe(Effect.scoped),
  );

  it("keeps the settings of the account that is replaced, not of one that left before", () => {
    const post = loadPost({
      li_1: { platform: "linkedin", visibility: "public" },
      li_2: approved.li_1,
    });
    const draft = postToDraft(post);
    const saved = withSavedAccounts(draft, draft.platforms, { "linkedin:li_2": "tgt_li_2" });
    const replaced = withSavedAccounts(saved, draft.platforms, { "linkedin:li_9": "tgt_li_9" });

    assert.deepStrictEqual(replaced.loadedSettings?.optionsByKey["linkedin:li_9"], approved.li_1);
    assert.deepStrictEqual(replaced.targetIdByKey, { "linkedin:li_9": "tgt_li_9" });
  });

  describe("the alt text of a post", () => {
    const file = {
      altText: "Library text",
      byteSize: 1,
      contentType: "image/jpeg" as const,
      dimensions: "",
      durationLabel: null,
      filename: "team.jpg",
      publicUrl: "https://media.peal.example/team.jpg",
      zeroRecompression: true,
    };
    const files = ["med_1", "med_2"].map((id) => ({ ...file, id }));
    const [post] = mapDomainPostsViewToSamplePosts({
      post_1: {
        parts: [
          { altTextByMediaId: { med_1: "Own text" }, mediaIds: ["med_1", "med_2"], text: "Hello" },
        ],
        previewText: "Hello",
        scheduledAt: null,
        status: "draft",
        targets: [
          {
            options: approved.li_1,
            platform: "linkedin",
            socialAccountId: "li_1",
            targetId: "tgt_li_1",
          },
        ],
        title: "Launch",
      },
    });
    assert.isDefined(post);

    /** The post's content as the server has it, with this alt text on its first file. */
    const contentWith = (own: string) => {
      const content = post.reviewContent;
      assert.isDefined(content);

      return {
        ...content,
        parts: content.parts.map((part) => ({ ...part, altTextByMediaId: { med_1: own } })),
      };
    };

    const saveAfter = (
      edits: readonly AppMessage[],
      altTextByMediaId: Readonly<Record<string, string>> | undefined,
    ) =>
      Effect.gen(function* () {
        const { expected, live, story } = yield* openApproved(linkedIn, undefined, post, files);
        const saves = (text: string) => {
          story.send(AppMessage.ChangedComposerText({ value: text }));
          story.send(AppMessage.SavedComposerPost({ status: "draft" }));
          story.resolve(
            expected({
              ...(altTextByMediaId !== undefined ? { altTextByMediaId } : {}),
              mediaIds: ["med_1", "med_2"],
              mode: "draft",
              scheduledAt: null,
            }),
            { data: { postId: "post_1" }, ok: true },
          );
          story.resolve(HydrateWorkspaceCommand, {
            error: null,
            failedSections: [],
            loadedSections: [],
            workspace: story.model.snapshot.workspaces[0] ?? live,
          });
        };
        for (const edit of edits) {
          story.send(edit);
        }
        saves("Hello!");
        saves("Hello again!");
      }).pipe(Effect.scoped);

    it.effect("stays as saved, whatever the media library says", () =>
      saveAfter([], { med_1: "Own text" }),
    );

    it.effect("comes from the media library for a file that is added again", () =>
      saveAfter(
        [
          AppMessage.ToggledComposerMedia({ mediaId: "med_2" }),
          AppMessage.ToggledComposerMedia({ mediaId: "med_2" }),
        ],
        { med_1: "Own text", med_2: "Library text" },
      ),
    );

    const media = AppRoute.Media({ params: { workspace: "northstar" } });
    const composer = AppRoute.PublishPost({
      params: { postId: "post_1", workspace: "northstar" },
    });
    /** Leaves the open post for the media library, edits a file there, and comes back. */
    const editInLibrary = (assetId: string, altText: string) => [
      AppMessage.ChangedRoute({ route: media }),
      AppMessage.UpdatedMediaAltText({ altText, assetId }),
      AppMessage.ChangedRoute({ route: composer }),
    ];

    it.effect("takes what the person types in the media library, for a file that had none", () =>
      saveAfter(editInLibrary("med_2", "Typed"), { med_1: "Own text", med_2: "Typed" }),
    );

    it.effect("takes a correction typed in the media library, and no other file's text", () =>
      saveAfter(editInLibrary("med_1", "Corrected"), { med_1: "Corrected" }),
    );

    it.effect("goes when the person clears it in the media library", () =>
      saveAfter(editInLibrary("med_1", ""), undefined),
    );

    for (const edited of ["Corrected", ""]) {
      it.effect(`takes an edit in the library once, also after a reload: "${edited}"`, () =>
        Effect.gen(function* () {
          const { expected, live, story } = yield* openApproved(linkedIn, undefined, post, files);
          const serverCopy = (own: string) => ({
            loadedSections: ["posts" as const, "media" as const],
            workspace: {
              ...live,
              mediaAssets: files,
              mediaSynced: true,
              posts: [{ ...post, reviewContent: contentWith(own) }],
            },
          });
          const reopen = () => {
            story.send(AppMessage.ChangedRoute({ route: media }));
            story.send(AppMessage.ChangedRoute({ route: composer }));

            return story.model.composerDraft.altTextByMediaId?.["med_1"];
          };
          for (const message of editInLibrary("med_1", edited)) {
            story.send(message);
          }

          // The server's copy still has the old text, so the edit isn't lost.
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              ...serverCopy("Own text"),
              hydrationSeq: story.model.workspaceHydrationSeq[live.id] ?? 0,
              syncDrafts: false,
            }),
          );
          assert.isTrue(story.model.snapshot.workspaces[0]?.mediaSynced);
          assert.strictEqual(reopen(), edited);
          const stored = readWorkspaceLocalMeta({
            userId: "user_1",
            workspaceId: live.id,
          })?.mediaAssets;
          assert.deepStrictEqual(stored?.find(({ id }) => id === "med_1")?.altTextReplaces, {
            post_1: "Own text",
          });

          story.send(AppMessage.SavedComposerPost({ status: "draft" }));
          story.resolve(
            expected({
              ...(edited === "" ? {} : { altTextByMediaId: { med_1: edited } }),
              mediaIds: ["med_1", "med_2"],
              mode: "draft",
              scheduledAt: null,
            }),
            { data: { postId: "post_1" }, ok: true },
          );
          // Once a save took it, a text set through the API later stays.
          story.resolve(HydrateWorkspaceCommand, {
            ...serverCopy("Set through the API"),
            error: null,
            failedSections: [],
          });
          assert.strictEqual(reopen(), "Set through the API");
        }).pipe(Effect.scoped),
      );
    }

    it("needs a new approval once it was edited in the media library", () => {
      const approvedPost = { ...post, status: "approved" as const };
      const workspace = {
        ...makeEmptyWorkspaceRecord({ id: "ws_live", name: "Northstar", slug: "northstar" }),
        mediaAssets: files,
        posts: [approvedPost],
      };
      const revisionAfter = (altText: string) =>
        postToDraft(
          approvedPost,
          "UTC",
          withEditedAltText(workspace, { altText, assetId: "med_1" }).mediaAssets,
        ).approvedRevision;

      const { revision } = contentWith("Own text");
      assert.strictEqual(postToDraft(approvedPost, "UTC", files).approvedRevision, revision);
      assert.strictEqual(revisionAfter("Own text"), revision);
      assert.isUndefined(revisionAfter("Corrected"));
    });

    const duplicateAfter = (
      edits: readonly AppMessage[],
      altTextByMediaId: Readonly<Record<string, string>>,
    ) =>
      Effect.gen(function* () {
        const { expected, live, story } = yield* openApproved(linkedIn, undefined, post, files);
        for (const edit of edits) {
          story.send(edit);
        }
        story.send(AppMessage.DuplicatedPost({ postId: "post_1" }));
        story.resolve(backToPublish, "navigated");
        story.resolve(
          expected({
            altTextByMediaId,
            editingPostId: null,
            existingTargetIdByKey: { "linkedin:li_1": "tgt_linkedin_li_1" },
            mediaIds: ["med_1", "med_2"],
            mode: "draft",
            scheduledAt: null,
            title: "Launch (Copy)",
          }),
          { data: { postId: "post_2" }, ok: true },
        );
        story.resolve(HydrateWorkspaceCommand, {
          error: null,
          failedSections: [],
          loadedSections: [],
          workspace: live,
        });
      }).pipe(Effect.scoped);

    it.effect("stays the same on a duplicate", () => duplicateAfter([], { med_1: "Own text" }));

    it.effect("is the one typed in the media library on a duplicate", () =>
      duplicateAfter(editInLibrary("med_1", "Corrected"), { med_1: "Corrected" }),
    );
  });

  it.effect("applies a setting picked here to an account that had none", () =>
    Effect.gen(function* () {
      const settings = {
        tt_1: { brandContent: true, commercialContent: true, platform: "tiktok" },
        tt_2: { disableDuet: false, platform: "tiktok" },
        yt_1: { platform: "youtube", privacy: "private" },
        yt_2: undefined,
        yt_3: { platform: "youtube", privacy: "public" },
      } satisfies Settings;
      const { live, post, story } = yield* openApproved(settings);
      const savedAfter = () => {
        const draft = story.model.composerDraft;

        return Object.fromEntries(
          Object.keys(settings).map((accountId) => [
            accountId,
            targetOptionsToSave({
              accountId,
              loaded: draft.loadedSettings,
              platform: platformOf(accountId),
              settings: draft,
              usedFallbackConnection: false,
            }),
          ]),
        );
      };
      assert.isUndefined(savedAfter()["yt_2"]);

      // Pressing the choice already on screen counts: it is what the person confirms.
      story.send(AppMessage.ChangedComposerYoutubeOptions({ options: { privacy: "private" } }));
      assert.isTrue(
        isComposerContentDirty(story.model.composerDraft, story.model.composerBaselineDraft),
      );
      assert.deepStrictEqual(savedAfter(), {
        ...settings,
        yt_2: { platform: "youtube", privacy: "private" },
      });
      story.send(AppMessage.ChangedComposerYoutubeOptions({ options: { privacy: "unlisted" } }));
      story.send(
        AppMessage.ChangedComposerTiktokOptions({
          options: {
            brandContent: true,
            commercialContent: true,
            privacyLevel: "PUBLIC_TO_EVERYONE",
          },
        }),
      );
      assert.deepStrictEqual(savedAfter(), {
        ...settings,
        tt_1: { ...settings.tt_1, privacyLevel: "PUBLIC_TO_EVERYONE" },
        tt_2: {
          ...settings.tt_2,
          brandContent: true,
          commercialContent: true,
          privacyLevel: "PUBLIC_TO_EVERYONE",
        },
        yt_1: { platform: "youtube", privacy: "unlisted" },
        yt_2: { platform: "youtube", privacy: "unlisted" },
      });
      assert.deepStrictEqual(story.model.snapshot.workspaces[0]?.posts[0], post);
      assert.strictEqual(live.id, "ws_live");
    }).pipe(Effect.scoped),
  );

  it.effect("asks TikTok about the account the post goes to", () =>
    Effect.gen(function* () {
      const { live, story } = yield* openApproved({ tt_2: approved.tt_2 }, [
        connection("tt_1"),
        connection("tt_2"),
      ]);
      const shown = resolveActiveTikTokCreatorInfo(story.model, live, story.model.composerDraft);
      assert.strictEqual(shown.creatorInfo?.creatorNickname, "Creator tt_2");
    }).pipe(Effect.scoped),
  );

  it.effect("copies the settings of a duplicated post", () =>
    Effect.gen(function* () {
      const { expected, live, post, story } = yield* openApproved({
        yt_1: { platform: "youtube", privacy: "private", tags: ["launch"] },
      });
      story.send(AppMessage.DuplicatedPost({ postId: post.id }));
      story.resolve(backToPublish, "navigated");
      story.resolve(
        expected({
          editingPostId: null,
          existingTargetIdByKey: { "youtube:yt_1": "tgt_youtube_yt_1" },
          mode: "draft",
          scheduledAt: null,
          title: "Launch (Copy)",
          youtubeOptions: { privacy: "private" },
        }),
        { data: { postId: "post_2" }, ok: true },
      );
      story.resolve(HydrateWorkspaceCommand, {
        error: null,
        failedSections: [],
        loadedSections: [],
        workspace: live,
      });
    }).pipe(Effect.scoped),
  );

  const duplicate = (settings: Settings, connections: SampleConnection[]) =>
    Effect.gen(function* () {
      const { expectedArgs, live, post, story } = yield* openApproved(settings, connections);
      story.send(AppMessage.DuplicatedPost({ postId: post.id }));
      story.resolve(backToPublish, "navigated");
      const copied = expectedArgs({
        editingPostId: null,
        existingTargetIdByKey: Object.fromEntries(
          Object.keys(settings).map((id) => [`linkedin:${id}`, `tgt_linkedin_${id}`]),
        ),
        mode: "draft",
        scheduledAt: null,
        title: "Launch (Copy)",
      });
      story.resolve(SavePostCommand.make(copied), { data: { postId: "post_2" }, ok: true });
      story.resolve(HydrateWorkspaceCommand, {
        error: null,
        failedSections: [],
        loadedSections: [],
        workspace: live,
      });
      const sent = yield* Effect.promise(() =>
        sentBy(() => savePostRpc({ ...copied, connections })),
      );

      return {
        saved: Object.fromEntries(
          (sent.find(({ tag }) => tag === "CreatePost")?.input.targets ?? []).map((target) => [
            target.socialAccountId,
            target.options,
          ]),
        ),
        toast: story.model.toasts.find(({ title }) => title.startsWith("Duplicated")),
      };
    }).pipe(Effect.scoped);

  const twoPages = {
    li_1: { platform: "linkedin", visibility: "public" },
    li_2: { platform: "linkedin", visibility: "connections" },
  } satisfies Settings;

  it.effect("duplicates a post for the accounts it had", () =>
    Effect.gen(function* () {
      const both = connectionsOf(twoPages);
      const second = yield* duplicate({ li_2: twoPages.li_2 }, both);
      assert.deepStrictEqual(second.saved, { li_2: twoPages.li_2 });
      assert.isUndefined(second.toast?.description);

      assert.deepStrictEqual((yield* duplicate(twoPages, both)).saved, { ...twoPages });
    }),
  );

  it.effect("says when a duplicated post loses an account", () =>
    Effect.gen(function* () {
      const moved = yield* duplicate({ li_2: twoPages.li_2 }, [connection("li_1")]);
      assert.deepStrictEqual(moved.saved, { li_1: twoPages.li_2 });
      assert.match(moved.toast?.description ?? "", /LinkedIn.*Account li_1/u);

      const reduced = yield* duplicate(twoPages, [connection("li_1")]);
      assert.deepStrictEqual(reduced.saved, { li_1: twoPages.li_1 });
      assert.match(reduced.toast?.description ?? "", /1 LinkedIn account/u);
    }),
  );
});
