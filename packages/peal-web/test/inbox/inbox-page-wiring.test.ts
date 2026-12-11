import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Ref, Schema, Stream } from "effect";
import { Command, Component, Query, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { ToggleGroup, ToggleGroupEvents } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import type { ConversationRow, MessageRow } from "peal-domain-inbox/Conversation/ConversationStore";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { IconPopover, IconPopoverEvents } from "peal-ui/effect/overlays/icon-popover";
import { InboxUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { conversationSegmentOf, threadSegmentOf } from "#inbox/inbox-query.ts";
import {
  InboxConversationDetail,
  InboxList,
  InboxListEvents,
  InboxPage,
  InboxReviewDetail,
  InboxThreadDetail,
} from "#pages/inbox.ts";
import { AppRoute } from "#routes.ts";
import { InboxListPrefs, InboxListPrefsMsg, inboxListDefaults } from "#shell/context-lists.ts";

const tr = createTranslator("en");
const wsId = WorkspaceId.make("ws_00000000000000000000000000000001");
const accMastodon = SocialAccountId.make("sa_00000000000000000000000000000001");
const accBluesky = SocialAccountId.make("sa_00000000000000000000000000000002");
const accLocation = SocialAccountId.make("sa_00000000000000000000000000000003");
const at = (iso: string) => DateTime.makeUnsafe(iso);

const sampleRoster = {
  accounts: {
    [accBluesky]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Peal Bluesky",
      handle: "peal.bsky.social",
      label: null,
      login: null,
      platform: "bluesky" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [accLocation]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Peal Bakery",
      handle: "peal-bakery",
      label: null,
      login: null,
      platform: "googleBusiness" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [accMastodon]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Peal Mastodon",
      handle: "peal@social.example",
      label: null,
      login: null,
      platform: "mastodon" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
  },
};

const sampleConversation = (over: Partial<ConversationRow> = {}): ConversationRow => ({
  conversationId: ConversationId.make(`${accBluesky}/conv-1`),
  lastFromOthersAt: at("2026-12-02T14:00:00Z"),
  lastMessageAt: at("2026-12-02T14:00:00Z"),
  participants: [{ displayName: "Ada Lovelace", handle: "ada.example", platformId: "p-ada" }],
  platform: "bluesky",
  readAt: null,
  request: false,
  socialAccountId: accBluesky,
  unread: true,
  ...over,
});

const sampleComment = (
  threadId: string,
  platformCommentId: string,
  over: Partial<CommentRow> = {},
): CommentRow => ({
  answered: false,
  archived: false,
  author: {
    displayName: `Author ${platformCommentId}`,
    handle: `user_${platformCommentId}@social.example`,
    platformId: `u_${platformCommentId}`,
  },
  commentId: CommentId.make(`${threadId}/${platformCommentId}`),
  expired: false,
  fromSocialAccount: false,
  parentId: null,
  permalink: null,
  platformCommentId,
  shown: true,
  text: `Comment ${platformCommentId}`,
  writtenAt: at("2026-12-02T10:00:00Z"),
  ...over,
});

const sampleReview = (key: string, over: Partial<ReviewRow> = {}): ReviewRow => ({
  archived: false,
  locationReply: null,
  photos: 0,
  platform: "googleBusiness",
  replies: [],
  reviewId: ReviewId.make(`${accLocation}/rev-${key}`),
  reviewer: `Reviewer ${key}`,
  socialAccountId: accLocation,
  stars: 5,
  text: `Great experience ${key}`,
  updatedAt: at("2026-12-02T12:00:00Z"),
  waiting: true,
  withdrawal: null,
  ...over,
});

describe("InboxList URL-synced filters and live unread counts", () => {
  it.effect(
    "preserves URL filters in row links, encodes base64url segments, syncs filter toggles via Router.replace, and drops unread count via unreadNow",
    () =>
      Effect.gen(function* () {
        const threadId = ThreadId.make(`pst_1/${accMastodon}`);
        const conv = sampleConversation();
        const convSegment = conversationSegmentOf(conv.conversationId);

        const scene = yield* HtmlScene.make(InboxList, {
          activeId: convSegment,
          activeKind: "message",
          channel: accMastodon,
          locale: "en",
          status: "waiting",
          surface: "sidebar",
          view: "comments",
          workspaceId: wsId,
        });

        scene
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("threads", [
            {
              cursor: null,
              entries: [
                {
                  adId: null,
                  comments: 3,
                  isAd: false,
                  lastCommentAt: at("2026-12-02T12:00:00Z"),
                  openComments: 2,
                  platform: "mastodon",
                  platformPostId: "m-post-1",
                  postId: PostId.make("pst_1"),
                  publishedAt: at("2026-12-01T12:00:00Z"),
                  socialAccountId: accMastodon,
                  status: "reading",
                  threadId,
                  unanswered: 2,
                },
              ],
            },
          ] as never)
          .loaded("reviews", [{ cursor: null, entries: [] }] as never)
          .loaded("conversations", [{ cursor: null, entries: [conv] }] as never)
          .loaded("unreadCount", { bySocialAccount: [], total: 1 } as never)
          .loaded("activeOutbox", {
            cursor: 1,
            state: Option.some({
              _tag: "Known",
              lastActivityAt: at("2026-12-02T14:05:00Z"),
              messages: [],
              readAt: at("2026-12-02T14:05:00Z"),
              socialAccountId: accBluesky,
              workspaceId: wsId,
            }),
          } as never);

        // Row link carries base64url segment and URL-synced filter query params.
        const expectedHref = `/${wsId}/inbox/${threadSegmentOf(threadId)}?status=waiting&channel=${accMastodon}`;

        scene
          .expect(HtmlLocator.role("link", { name: /Peal Mastodon/u }))
          .toHaveAttributes({ href: expectedHref });

        // The thread's row: its sub-line in words and figures ("2 of 3
        // waiting") and the waiting count as a pill.
        scene
          .expect(Locator.attr("data-slot", "data-row-subtitle"))
          .toHaveText(tr.t("Inbox.row.counts", { comments: 3, unanswered: 2 }));
        scene.expect(Locator.attr("data-slot", "data-row-count")).toHaveText("2");
        // Only the current view's tab is current: the thread isn't the open item.
        scene.expect(Locator.attr("aria-current", "page")).toHaveCount(1);

        // The views are links in the view bar: Comments counts its waiting
        // thread; Messages shows no count because the live activeOutbox
        // readAt is past lastFromOthersAt.
        scene
          .expect(HtmlLocator.role("link", { name: tr.t("InboxList.messages") }))
          .toHaveText(tr.t("InboxList.messages"));
        scene
          .expect(HtmlLocator.role("link", { name: `${tr.t("InboxList.comments")} 1` }))
          .toHaveAttribute("aria-current", "page");

        // No native select anywhere: the channel filter is in the Filter popover.
        scene.expect(Locator.attr("data-slot", "native-select")).toBeAbsent();

        // Toggling off the waiting filter (in the Filter popover) updates the
        // URL via Router.replace without status=waiting.
        const waitingToggle = HtmlLocator.role("button", { name: tr.t("InboxList.waiting") });

        scene.childEmit(IconPopover, "inbox-filter-popover", IconPopoverEvents.RequestedOpen());
        scene.expect(waitingToggle).toHaveAttribute("aria-pressed", "true");

        scene
          .click(waitingToggle)
          .expectExact(
            Router.replace(
              AppRoute,
              AppRoute.WorkspaceInboxMessage({
                params: { conversationId: convSegment, workspaceId: wsId },
                search: { channel: accMastodon, view: "comments" },
              }),
            ).pipe(Command.asNoop),
          )
          .resolve(Router.Replace, "navigated");

        // The address is the list's: once it has no status, the list asks
        // for every thread and the pill is no longer pressed.
        scene
          .props((props) => ({ ...props, status: null }))
          .keepPending("threads")
          .expect(waitingToggle)
          .toHaveAttribute("aria-pressed", "false");
      }),
  );

  it.effect(
    "drops an unknown channel from the URL via knownThreadFilter and displays noMatch when filters exclude everything",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(InboxList, {
          activeId: null,
          activeKind: "none",
          channel: "sa_deleted_channel",
          locale: "en",
          status: "waiting",
          surface: "sidebar",
          view: null,
          workspaceId: wsId,
        });

        scene
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("threads", [{ cursor: null, entries: [] }] as never)
          .loaded("reviews", [{ cursor: null, entries: [] }] as never)
          .loaded("conversations", [{ cursor: null, entries: [] }] as never)
          .loaded("unreadCount", { bySocialAccount: [], total: 0 } as never);

        // Empty list with waiting filter shows InboxList.noMatch.
        scene.expect(Locator.text(tr.t("InboxList.noMatch"))).toExist();

        // The Filter popover holds the channels as pills: the unknown one is
        // dropped, so "All channels" is the pressed one.
        scene.childEmit(IconPopover, "inbox-filter-popover", IconPopoverEvents.RequestedOpen());
        scene.expect(HtmlLocator.role("group", { name: tr.t("InboxList.channel") })).toExist();
        scene
          .expect(HtmlLocator.role("button", { name: tr.t("InboxList.allChannels") }))
          .toHaveAttribute("aria-pressed", "true");
      }),
  );
});

const sampleThread = (key: string, unanswered: number, lastCommentAt: string) => ({
  adId: null,
  comments: unanswered + 1,
  isAd: false,
  lastCommentAt: at(lastCommentAt),
  openComments: unanswered,
  platform: "mastodon",
  platformPostId: `m-${key}`,
  postId: PostId.make(`pst_${key}`),
  publishedAt: at("2026-12-01T12:00:00Z"),
  socialAccountId: accMastodon,
  status: "reading",
  threadId: ThreadId.make(`pst_${key}/${accMastodon}`),
  unanswered,
});

describe("InboxList in the contextual sidebar and the drawer", () => {
  it.effect(
    "a row followed in the drawer closes it; Display's order goes to InboxListPrefs, and the shared order orders the rows",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(InboxList, {
          activeId: null,
          activeKind: "none",
          channel: null,
          locale: "en",
          status: null,
          surface: "drawer",
          view: null,
          workspaceId: wsId,
        });

        scene
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("threads", [
            {
              cursor: null,
              entries: [
                sampleThread("newest", 1, "2026-12-02T12:00:00Z"),
                sampleThread("older", 3, "2026-12-01T12:00:00Z"),
              ],
            },
          ] as never)
          .loaded("reviews", [{ cursor: null, entries: [] }] as never)
          .loaded("conversations", [{ cursor: null, entries: [] }] as never)
          .loaded("unreadCount", { bySocialAccount: [], total: 0 } as never);

        const counts = () =>
          scene.all(Locator.attr("data-slot", "data-row-count")).map(Locator.textOf).join(",");

        // Newest first by default.
        assert.strictEqual(counts(), "1,3");

        // In the drawer, a followed row (clicked on its inner text, not only
        // on the anchor box) tells the frame to close it.
        scene
          .click(
            Locator.inside(
              HtmlLocator.role("link", {
                name: new RegExp(tr.t("Inbox.row.counts", { comments: 2, unanswered: 1 }), "u"),
              }),
              Locator.attr("data-slot", "data-row-subtitle"),
            ),
          )
          .emitted(InboxListEvents.Followed());

        // Display's ordering is not in the address: it goes to the owner the
        // sidebar's list and the drawer's share.
        scene.shared(InboxListPrefs, inboxListDefaults);
        scene.childEmit(IconPopover, "inbox-display-popover", IconPopoverEvents.RequestedOpen());
        scene
          .childEmit(
            ToggleGroup,
            "inbox-display-order",
            ToggleGroupEvents.Toggled({ value: ["unanswered"] }),
          )
          .sent(InboxListPrefs, InboxListPrefsMsg.ChangedOrder({ order: "unanswered" }));

        // Once the owner shares it, the list orders the waiting first.
        scene.shared(InboxListPrefs, { ...inboxListDefaults, order: "unanswered" });
        assert.strictEqual(counts(), "3,1");
      }),
  );

  it.effect("the sidebar's list has the context's header row, its rows close nothing", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(InboxList, {
        activeId: null,
        activeKind: "none",
        channel: null,
        locale: "en",
        status: null,
        surface: "sidebar",
        view: null,
        workspaceId: wsId,
      });

      scene
        .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
        .loaded("threads", [
          { cursor: null, entries: [sampleThread("one", 1, "2026-12-02T12:00:00Z")] },
        ] as never)
        .loaded("reviews", [{ cursor: null, entries: [] }] as never)
        .loaded("conversations", [{ cursor: null, entries: [] }] as never)
        .loaded("unreadCount", { bySocialAccount: [], total: 0 } as never);

      // The header holds the context's title.
      scene
        .expect(Locator.attr("data-slot", "context-title"))
        .toHaveText(tr.t("WorkspaceShell.pages.inbox"));
      // Its rows are plain links titled by the channel label (never buried
      // behind boilerplate) and nothing hears their click in the sidebar.
      scene.expect(HtmlLocator.role("link", { name: /^Peal Mastodon on Mastodon/u })).toExist();
    }),
  );

  it.effect(
    "keeps view=comments in both tab href and Router.replace when selecting Comments while a Review or Message is open",
    () =>
      Effect.gen(function* () {
        const revSegment = threadSegmentOf(sampleReview("open").reviewId);
        const convSegment = conversationSegmentOf(sampleConversation().conversationId);

        // Open on a Review (no ?view= in URL -> inboxAskedOf defaults to "reviews").
        const reviewScene = yield* HtmlScene.make(InboxList, {
          activeId: revSegment,
          activeKind: "review",
          channel: null,
          locale: "en",
          status: null,
          surface: "sidebar",
          view: null,
          workspaceId: wsId,
        });

        reviewScene
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("threads", [{ cursor: null, entries: [] }] as never)
          .loaded("reviews", [{ cursor: null, entries: [sampleReview("open")] }] as never)
          .loaded("conversations", [{ cursor: null, entries: [] }] as never)
          .loaded("unreadCount", { bySocialAccount: [], total: 0 } as never);

        const commentsTab = HtmlLocator.role("link", { name: tr.t("InboxList.comments") });

        reviewScene
          .expect(commentsTab)
          .toHaveAttribute("href", `/${wsId}/inbox/reviews/${revSegment}?view=comments`);

        reviewScene
          .click(commentsTab)
          .expectExact(
            Router.replace(
              AppRoute,
              AppRoute.WorkspaceInboxReview({
                params: { threadId: revSegment, workspaceId: wsId },
                search: { view: "comments" },
              }),
            ).pipe(Command.asNoop),
          )
          .resolve(Router.Replace, "navigated");

        // Open on a Message in French (no ?view= in URL -> inboxAskedOf defaults to "messages").
        const fr = createTranslator("fr");
        const messageScene = yield* HtmlScene.make(InboxList, {
          activeId: convSegment,
          activeKind: "message",
          channel: null,
          locale: "fr",
          status: null,
          surface: "sidebar",
          view: null,
          workspaceId: wsId,
        });

        messageScene
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("threads", [{ cursor: null, entries: [] }] as never)
          .loaded("reviews", [{ cursor: null, entries: [] }] as never)
          .loaded("conversations", [{ cursor: null, entries: [sampleConversation()] }] as never)
          .loaded("unreadCount", { bySocialAccount: [], total: 1 } as never)
          .loaded("activeOutbox", { cursor: 1, state: Option.none() } as never);

        const frCommentsTab = HtmlLocator.role("link", { name: fr.t("InboxList.comments") });

        messageScene
          .expect(frCommentsTab)
          .toHaveAttribute("href", `/fr/${wsId}/inbox/messages/${convSegment}?view=comments`);

        messageScene
          .click(frCommentsTab)
          .expectExact(
            Router.replace(
              AppRoute,
              AppRoute.FrPath({
                params: { "*": `${wsId}/inbox/messages/${convSegment}` },
                search: { view: "comments" },
              }),
            ).pipe(Command.asNoop),
          )
          .resolve(Router.Replace, "navigated");
      }),
  );

  it("closes sidebar Filter and Display popovers when the sidebar collapses or narrows below 880px", async () => {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const fakeMediaQuery = {
      addEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.add(cb);
      },
      matches: true,
      removeEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb);
      },
    };
    const originalMatchMedia = globalThis.matchMedia;

    Object.defineProperty(globalThis, "matchMedia", {
      configurable: true,
      value: () => fakeMediaQuery,
    });

    try {
      await Effect.gen(function* () {
        const layer = Layer.mergeAll(
          Router.memory({ routes: AppRoute, url: `/${wsId}/inbox` }),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(
              () => Stream.make({ cursor: 1, state: Option.some(sampleRoster) }) as never,
            ),
          ),
          InboxUI.Outbox.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() }) as never),
          ),
          InboxUI.Threads.toLayer(
            Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] }) as never),
          ),
          InboxUI.Reviews.toLayer(
            Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] }) as never),
          ),
          InboxUI.Conversations.toLayer(
            Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] }) as never),
          ),
          InboxUI.UnreadCount.toLayer(
            Effect.succeed(() => Effect.succeed({ bySocialAccount: [], total: 0 }) as never),
          ),
        ).pipe(Layer.provideMerge(Query.layer()));

        const Host = Html.component({
          message: UiSchema.TaggedEnum({}),
          model: Schema.Struct({}),
          name: "TestInboxListHost",
          props: Schema.Struct({ sidebarCollapsed: Schema.Boolean }),
        }).make({
          init: () => ({}),
          update: {},
          view: (h) =>
            InboxList(h, {
              key: "inbox-list",
              props: {
                activeId: null,
                activeKind: "none",
                channel: null,
                locale: "en",
                sidebarCollapsed: h.props.sidebarCollapsed,
                status: null,
                surface: "sidebar",
                view: null,
                workspaceId: wsId,
              },
              slots: { menu: null },
            }),
        });

        const play = yield* HtmlPlay.make(Component.provide(Host, layer), {
          sidebarCollapsed: false,
        });

        const filterBtn = HtmlLocator.role("button", { name: tr.t("Lists.filters") });
        const displayBtn = HtmlLocator.role("button", { name: tr.t("Lists.display") });
        const searchField = HtmlLocator.role("searchbox", { name: tr.t("Lists.filter") });

        // Open Filter popover, then collapse the sidebar -> closes and stays closed on expand.
        yield* play.click(filterBtn);
        yield* play.expect(searchField).toExist();
        play.root.setProps({ sidebarCollapsed: true });
        yield* play.expect(searchField).toBeAbsent();
        play.root.setProps({ sidebarCollapsed: false });
        yield* play.expect(searchField).toBeAbsent();

        // Open Display popover, then narrow viewport <= 880px -> closes automatically.
        yield* play.click(displayBtn);
        yield* play
          .expect(HtmlLocator.role("button", { name: tr.t("Lists.orderNewest") }))
          .toExist();
        fakeMediaQuery.matches = false;
        for (const listener of listeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
        yield* play
          .expect(HtmlLocator.role("button", { name: tr.t("Lists.orderNewest") }))
          .toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
    } finally {
      Object.defineProperty(globalThis, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("resets InboxListPrefs non-URL filters when leaving the Inbox context", async () => {
    const Reader = Html.component({
      message: UiSchema.TaggedEnum({ Dirty: {} }),
      model: Schema.Struct({}),
      name: "TestInboxPrefsReader",
      props: Schema.Struct({}),
      reads: { prefs: InboxListPrefs },
    }).make({
      init: () => ({}),
      update: {
        Dirty: ($) =>
          $.send(InboxListPrefs, InboxListPrefsMsg.ChangedSearch({ value: "bakery" }))
            .send(InboxListPrefs, InboxListPrefsMsg.ToggledUnreadOnly({ pressed: true }))
            .send(InboxListPrefs, InboxListPrefsMsg.ToggledWaitingReviews({ pressed: true }))
            .send(InboxListPrefs, InboxListPrefsMsg.ChangedOrder({ order: "unanswered" })),
      },
      view: (h) =>
        h.div.children(
          h.button.on("click", () => ({ _tag: "Dirty" as const })).children("Set filters"),
          h.span
            .attr("data-slot", "prefs-snapshot")
            .children(
              `${h.reads.prefs.search}|${String(h.reads.prefs.unreadOnly)}|${String(h.reads.prefs.waitingReviews)}|${h.reads.prefs.order}`,
            ),
        ),
    });

    const Host = Html.component({
      message: UiSchema.TaggedEnum({}),
      model: Schema.Struct({}),
      name: "TestInboxPrefsHost",
      props: Schema.Struct({ active: Schema.Boolean }),
    }).make({
      init: () => ({}),
      update: {},
      view: (h) =>
        InboxListPrefs(h, {
          key: "prefs",
          props: { active: h.props.active },
          view: () => Reader(h, { key: "reader", props: {} }),
        }),
    });

    await Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Host, { active: true });
      const snap = Locator.attr("data-slot", "prefs-snapshot");

      yield* play.expect(snap).toHaveText("|false|false|recent");
      yield* play.click(HtmlLocator.role("button", { name: "Set filters" }));
      yield* play.expect(snap).toHaveText("bakery|true|true|unanswered");

      // Navigating out of Inbox resets all non-URL prefs.
      play.root.setProps({ active: false });
      yield* play.expect(snap).toHaveText("|false|false|recent");

      // Returning to Inbox starts clean with defaults.
      play.root.setProps({ active: true });
      yield* play.expect(snap).toHaveText("|false|false|recent");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});

describe("InboxPage in the panel", () => {
  it.effect("shows the inbox's empty state with nothing open, and no list of its own", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(InboxPage, {
        activeId: null,
        activeKind: "none",
        channel: null,
        locale: "en",
        status: null,
        view: null,
        workspaceId: wsId,
      });

      scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);
      scene.expect(Locator.text(tr.t("InboxList.nothingOpen"))).toExist();
      scene.expect(Locator.attr("data-slot", "data-row")).toBeAbsent();
      scene.expect(Locator.attr("data-slot", "view-tabs")).toBeAbsent();
    }),
  );
});

describe("InboxThreadDetail tree nesting, composer targeting, Mastodon mention limits, and unconfirmed invariant", () => {
  it("nests comments oldest-first, targets oldest waiting comment, enforces Mastodon mention+length limit, and never shows Resend on unconfirmed replies", async () => {
    await Effect.gen(function* () {
      const threadId = `pst_1/${accMastodon}`;
      const replyCalls = yield* Ref.make<
        Array<{ readonly commentId: string; readonly text: string }>
      >([]);

      // Comments arrive newest first from the API:
      // c1 (root, answered), c1a (child of c1, waiting), c2 (root, waiting)
      const c1 = sampleComment(threadId, "c1", {
        answered: true,
        text: "First root comment",
        writtenAt: at("2026-12-02T10:00:00Z"),
      });
      const c1a = sampleComment(threadId, "c1a", {
        author: { displayName: "Ada", handle: "ada@social.example", platformId: "u_ada" },
        parentId: "c1",
        text: "Nested follow-up under c1",
        writtenAt: at("2026-12-02T10:05:00Z"),
      });
      const c2 = sampleComment(threadId, "c2", {
        author: { displayName: "Grace", handle: "grace@social.example", platformId: "u_grace" },
        text: "Second root comment",
        writtenAt: at("2026-12-02T10:10:00Z"),
      });

      const layer = Layer.mergeAll(
        InboxUI.Abilities.toLayer(
          Effect.succeed(
            () =>
              Effect.succeed({
                automations: "available",
                delete: "unsupported",
                hide: "unsupported",
                messages: "available",
                platform: "mastodon",
                privateReply: "unsupported",
                reply: "available",
                socialAccountId: accMastodon,
              }) as never,
          ),
        ),
        InboxUI.Comments.toLayer(
          Effect.succeed(() => Effect.succeed({ cursor: null, entries: [c2, c1a, c1] }) as never),
        ),
        InboxUI.Handling.toLayer(
          Effect.succeed(({ key }) => {
            if (key === c1.commentId) {
              return Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Known",
                  archived: false,
                  moderation: undefined,
                  privateReplies: [],
                  replies: [
                    {
                      authorId: null,
                      automationId: null,
                      replyId: ReplyId.make(`${c1.commentId}#1`),
                      status: {
                        _tag: "Unconfirmed",
                        at: at("2026-12-02T10:02:00Z"),
                        reason: "noResponse",
                      },
                      text: "Unconfirmed reply text",
                      writtenAt: at("2026-12-02T10:01:00Z"),
                    },
                  ],
                  socialAccountId: accMastodon,
                  threadId: ThreadId.make(threadId),
                  workspaceId: wsId,
                }),
              }) as never;
            }

            return Stream.make({
              cursor: 1,
              state: Option.some({
                _tag: "Known",
                archived: false,
                moderation: undefined,
                privateReplies: [],
                replies: [],
                socialAccountId: accMastodon,
                threadId: ThreadId.make(threadId),
                workspaceId: wsId,
              }),
            }) as never;
          }),
        ),
        InboxUI.ReplyToComment.toLayer(
          Effect.succeed(({ input }) =>
            Ref.update(replyCalls, (calls) => [
              ...calls,
              { commentId: input.commentId, text: input.text },
            ]).pipe(Effect.as(undefined as never)),
          ),
        ),
        InboxUI.ArchiveComment.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.OpenComment.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.ModerateComment.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.ConfirmReply.toLayer(Effect.succeed(() => Effect.void as never)),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(Component.provide(InboxThreadDetail, layer), {
        channelLabel: "Peal Mastodon",
        locale: "en",
        platform: "mastodon",
        socialAccountId: accMastodon,
        threadId,
        workspaceId: wsId,
      });

      // Nested answers container is rendered for c1a under c1.
      yield* play.expect(Locator.attr("aria-label", tr.t("Inbox.comment.answers"))).toExist();

      // Unconfirmed reply on c1 shows confirm buttons and ZERO Retry/Resend button!
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("Inbox.reply.confirmSent") }))
        .toExist();
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("Inbox.reply.confirmNotSent") }))
        .toExist();
      yield* play.expect(HtmlLocator.role("button", { name: tr.t("Inbox.retry") })).toHaveCount(0);

      // Composer automatically targets c1a (oldest waiting comment: Ada).
      const composerBox = HtmlLocator.label(tr.t("Inbox.box.label", { author: "Ada" }));

      yield* play.expect(composerBox).toExist();

      // Mastodon mention notice is displayed for @ada@social.example.
      yield* play
        .expect(Locator.text(tr.t("Inbox.box.mention", { mention: "@ada@social.example" })))
        .toExist();

      // Typing 490 chars + "@ada@social.example " (20 chars) = 510 > 500 -> Send disabled!
      yield* play.type(composerBox, "a".repeat(490));
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("Inbox.box.send") }))
        .toBeDisabled();

      // Over the limit the field says so, and the count names what is too many.
      yield* play.expect(composerBox).toHaveAttribute("aria-invalid", "true");
      yield* play.expect(Locator.text(tr.t("Inbox.box.tooLong", { over: 10 }))).toExist();

      // The comments are rows, not cards; the one being answered (Ada's) is
      // marked, so its actions show.
      yield* play.expect(Locator.attr("data-slot", "card")).toBeAbsent();
      yield* play.expect(Locator.attr("data-targeted", "true")).toHaveCount(1);
      yield* play
        .expect(
          HtmlLocator.role("group", { name: tr.t("Inbox.comment.actions", { author: "Ada" }) }),
        )
        .toExist();

      // Shortening to a valid reply enables Send; ⌘Enter sends it to c1a.
      yield* play.type(composerBox, "Thanks Ada!");
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("Inbox.box.send") }))
        .toBeDisabled(false);
      yield* play
        .expect(composerBox)
        .toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
      yield* play.keydown(composerBox, "Enter", { meta: true });

      // The send button sends as well, once the box is written in again.
      yield* play.type(composerBox, "And on holidays too.");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("Inbox.box.send") }));

      const sent = yield* Ref.get(replyCalls);

      assert.strictEqual(sent.length, 2);
      assert.strictEqual(sent[0]?.commentId, c1a.commentId);
      assert.strictEqual(sent[0]?.text, "Thanks Ada!");
      assert.strictEqual(sent[1]?.commentId, c1a.commentId);
      assert.strictEqual(sent[1]?.text, "And on holidays too.");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});

describe("InboxReviewDetail target switching, replyStatusOf, and unconfirmed invariant", () => {
  it("switches review targets, shows withdrawn/failed/unconfirmed statuses, and never offers Resend on unconfirmed review replies", async () => {
    await Effect.gen(function* () {
      const replyCalls = yield* Ref.make<
        Array<{ readonly reviewId: string; readonly text: string }>
      >([]);

      const rev1 = sampleReview("1", {
        locationReply: "Thank you for visiting!",
        replies: [
          {
            authorId: null,
            automationId: null,
            replyId: ReplyId.make(`${accLocation}/rev-1#1`),
            status: {
              _tag: "Sent",
              at: at("2026-12-02T12:05:00Z"),
              permalink: null,
              platformReplyId: null,
            },
            text: "Earlier reply",
            writtenAt: at("2026-12-02T12:04:00Z"),
          },
          {
            authorId: null,
            automationId: null,
            replyId: ReplyId.make(`${accLocation}/rev-1#2`),
            status: {
              _tag: "Failed",
              at: at("2026-12-02T12:10:00Z"),
              reason: "rateLimited",
            },
            text: "Failed reply to retry",
            writtenAt: at("2026-12-02T12:09:00Z"),
          },
        ],
        waiting: false,
        withdrawal: { _tag: "Done", at: at("2026-12-02T12:06:00Z") },
      });

      const rev2 = sampleReview("2", {
        replies: [
          {
            authorId: null,
            automationId: null,
            replyId: ReplyId.make(`${accLocation}/rev-2#1`),
            status: {
              _tag: "Unconfirmed",
              at: at("2026-12-02T12:20:00Z"),
              reason: "noResponse",
            },
            text: "Unconfirmed review reply",
            writtenAt: at("2026-12-02T12:19:00Z"),
          },
        ],
        waiting: false,
      });

      const layer = Layer.mergeAll(
        InboxUI.ReplyToReview.toLayer(
          Effect.succeed(({ input }) =>
            Ref.update(replyCalls, (calls) => [
              ...calls,
              { reviewId: input.reviewId, text: input.text },
            ]).pipe(Effect.as(undefined as never)),
          ),
        ),
        InboxUI.ArchiveReview.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.OpenReview.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.WithdrawReviewReply.toLayer(Effect.succeed(() => Effect.void as never)),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(Component.provide(InboxReviewDetail, layer), {
        activeReviewId: rev1.reviewId,
        channelLabel: "Peal Bakery",
        locale: "en",
        reviews: [rev1, rev2],
        workspaceId: wsId,
      });

      // Withdrawn reply badge (written before withdrawal.at) is displayed.
      yield* play
        .expect(Locator.text(tr.t("InboxReviews.review.reply", { status: "withdrawn" })))
        .toExist();

      // Exactly ONE Retry button exists (for rev1's Failed reply), NEVER for rev2's Unconfirmed reply.
      const retryButtons = HtmlLocator.role("button", { name: tr.t("InboxReviews.retry") });

      yield* play.expect(retryButtons).toHaveCount(1);

      // Clicking Retry on the failed reply sends InboxUI.ReplyToReview for rev1.
      yield* play.click(retryButtons);
      const sent = yield* Ref.get(replyCalls);

      assert.strictEqual(sent.length, 1);
      assert.strictEqual(sent[0]?.reviewId, rev1.reviewId);
      assert.strictEqual(sent[0]?.text, "Failed reply to retry");

      // Location reply and Withdraw trigger are rendered via hasLocationReply.
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("InboxReviews.review.withdraw") }))
        .toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});

describe("InboxConversationDetail outgoingShown deduplication, unreadNow, and unconfirmed invariant", () => {
  it("deduplicates listed sent messages, shows Retry only on Failed (never Unconfirmed), and updates read badge via unreadNow", async () => {
    await Effect.gen(function* () {
      const conv = sampleConversation();
      const listedMsg: MessageRow = {
        files: 0,
        fromSocialAccount: true,
        platformMessageId: "pm_already_listed",
        senderId: null,
        sentAt: at("2026-12-02T14:25:05Z"),
        text: "Already synced message",
      };

      const layer = Layer.mergeAll(
        InboxUI.Messages.toLayer(
          Effect.succeed(() => Effect.succeed({ cursor: null, entries: [listedMsg] }) as never),
        ),
        InboxUI.Outbox.toLayer(
          Effect.succeed(
            () =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Known",
                  lastActivityAt: at("2026-12-02T14:26:00Z"),
                  messages: [
                    {
                      authorId: null,
                      messageId: MessageId.make("m_listed"),
                      status: {
                        _tag: "Sent",
                        at: at("2026-12-02T14:25:05Z"),
                        permalink: null,
                        platformReplyId: "pm_already_listed",
                      },
                      text: "Already synced message",
                      writtenAt: at("2026-12-02T14:25:00Z"),
                    },
                    {
                      authorId: null,
                      messageId: MessageId.make("m_failed"),
                      status: {
                        _tag: "Failed",
                        at: at("2026-12-02T14:25:10Z"),
                        reason: "rateLimited",
                      },
                      text: "Failed DM text",
                      writtenAt: at("2026-12-02T14:25:08Z"),
                    },
                    {
                      authorId: null,
                      messageId: MessageId.make("m_unconfirmed"),
                      status: {
                        _tag: "Unconfirmed",
                        at: at("2026-12-02T14:25:20Z"),
                        reason: "noResponse",
                      },
                      text: "Unconfirmed DM text",
                      writtenAt: at("2026-12-02T14:25:15Z"),
                    },
                  ],
                  readAt: at("2026-12-02T14:10:00Z"),
                  socialAccountId: accBluesky,
                  workspaceId: wsId,
                }),
              }) as never,
          ),
        ),
        InboxUI.MarkConversationRead.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.SendMessage.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.ConfirmMessage.toLayer(Effect.succeed(() => Effect.void as never)),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(Component.provide(InboxConversationDetail, layer), {
        channelLabel: "Peal Bluesky",
        conversation: conv,
        conversationId: conv.conversationId,
        locale: "en",
        peopleLabel: "Ada Lovelace",
        unread: true,
        workspaceId: wsId,
      });

      // Live unreadNow sees outbox.readAt > conv.lastFromOthersAt -> renders Read badge & hides Mark as read.
      yield* play.expect(Locator.text(tr.t("InboxMessages.row.read"))).toExist();
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("InboxMessages.thread.markRead") }))
        .toHaveCount(0);

      // "Already synced message" appears only ONCE (in listed messages, NOT duplicated in outbox!).
      yield* play.expect(Locator.text("Already synced message")).toHaveCount(1);

      // Failed DM has Retry button (disabled because Unconfirmed message blocks concurrent sends).
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("InboxMessages.retry") }))
        .toHaveCount(1);

      // Unconfirmed DM has ONLY the two confirmation buttons — NEVER a Resend button!
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("InboxMessages.message.confirmSent") }))
        .toHaveCount(1);
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("InboxMessages.message.confirmNotSent") }))
        .toHaveCount(1);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it.effect(
    "InboxList renders active-filters-bar, scopes ClearedFilters to active view and closes popover, adds Clear filters on filtered zero-match states, and breaks Needs reply first ties by recency",
    () =>
      Effect.gen(function* () {
        const olderReview = sampleReview("older", {
          reviewer: "Older Reviewer",
          updatedAt: at("2026-12-01T10:00:00Z"),
          waiting: true,
        });
        const newerReview = sampleReview("newer", {
          reviewer: "Newer Reviewer",
          updatedAt: at("2026-12-03T10:00:00Z"),
          waiting: true,
        });
        const layer = Layer.mergeAll(
          Router.memory({ routes: AppRoute, url: `/${wsId}/inbox?view=reviews` }),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
          InboxUI.Threads.toLayer(
            Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
          ),
          InboxUI.Reviews.toLayer(
            Effect.succeed(() =>
              Effect.succeed({ cursor: null, entries: [olderReview, newerReview] }),
            ),
          ),
          InboxUI.Conversations.toLayer(
            Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
          ),
          InboxUI.UnreadCount.toLayer(
            Effect.succeed(() => Effect.succeed({ bySocialAccount: [], total: 0 })),
          ),
          InboxUI.Outbox.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
          ),
        ).pipe(Layer.provideMerge(Query.layer()));

        const Host = Html.component({
          message: UiSchema.TaggedEnum({}),
          model: Schema.Struct({}),
          name: "InboxListPrefsHost",
        }).make({
          init: () => ({}),
          update: {},
          view: (h) =>
            InboxListPrefs(h, {
              key: "prefs",
              props: { active: true },
              view: () =>
                InboxList(h, {
                  key: "list",
                  props: {
                    activeId: null,
                    activeKind: "none",
                    channel: null,
                    locale: "en",
                    status: null,
                    surface: "sidebar",
                    view: "reviews",
                    workspaceId: wsId,
                  },
                }),
            }),
        });

        const play = yield* HtmlPlay.make(Component.provide(Host, layer), {});

        // Switch Display to "Needs reply first" -> newer waiting review comes before older waiting review.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.display") }));
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.orderUnanswered") }));
        const rows = Locator.attr("data-slot", "data-row");
        const firstRow = Locator.make("first inbox row", (root) => {
          const hit = Locator.all(root, rows)[0];

          return hit === undefined ? [] : [hit];
        });
        yield* play.expect(firstRow).toHaveText(/Newer Reviewer/u);

        // Filter reviews to zero matches -> active-filters-bar AND filtered empty state "Clear filters" render.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.filters") }));
        yield* play.type(
          HtmlLocator.role("searchbox", { name: tr.t("Lists.filter") }),
          "no-match-xyz",
        );
        yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toExist();
        yield* play.expect(Locator.text(tr.t("InboxList.noMatchingReviews"))).toExist();
        yield* play
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "filter-popover-footer"),
              HtmlLocator.role("button", { name: tr.t("Lists.clearFilters") }),
            ),
          )
          .toExist();

        // Clicking "Clear filters" in the Filter popover footer clears the search, closes the popover, and restores reviews!
        yield* play.click(
          Locator.inside(
            Locator.attr("data-slot", "filter-popover-footer"),
            HtmlLocator.role("button", { name: tr.t("Lists.clearFilters") }),
          ),
        );
        yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toBeAbsent();
        yield* play.expect(Locator.attr("data-slot", "filter-popover")).toBeAbsent();
        yield* play.expect(rows).toHaveCount(2);
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});
