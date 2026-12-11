import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Stream } from "effect";
import { Command, Query, Router } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import {
  Dialog,
  DialogEvents,
  Menu,
  MenuEvents,
  ToggleGroup,
  ToggleGroupEvents,
} from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { IconPopover, IconPopoverEvents } from "peal-ui/effect/overlays/icon-popover";
import { PopoverSelect, PopoverSelectEvents } from "peal-ui/effect/workspace/list-popovers";
import { PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { CurrentCalendarDayQuery, ShowToastCommand } from "#app-context.ts";
import { StartChannelConnectCommand } from "#browser/storage-commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  ChannelsPage,
  loadConnectablesCmd,
  NewChannelPage,
  NewChannelSecretForm,
} from "#pages/channels.ts";
import { PostsListMsg, PostsPage, retryPostsListCmd } from "#pages/posts.ts";
import { AppRoute, localizedRouteOf } from "#routes.ts";

const atIndex = (locator: Locator.Locator, index: number): Locator.Locator =>
  Locator.make(`${locator.description}[${String(index)}]`, (root) => {
    const match = Locator.all(root, locator)[index];

    return match === undefined ? [] : [match];
  });

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const activeId = SocialAccountId.make("sa_00000000000000000000000000000011");
const reconnectId = SocialAccountId.make("sa_00000000000000000000000000000012");
const disabledId = SocialAccountId.make("sa_00000000000000000000000000000013");
const pendingId = SocialAccountId.make("sa_00000000000000000000000000000014");
const disabledReconnectId = SocialAccountId.make("sa_00000000000000000000000000000015");

const postDraftId = PostId.make("pst_00000000000000000000000000000001");
const postApprovalId = PostId.make("pst_00000000000000000000000000000002");
const postScheduledId = PostId.make("pst_00000000000000000000000000000003");

const samplePosts = [
  // Intentionally placed out of visual group order (draft before approval and scheduled)
  // to verify keyboard navigation follows rendered group order: approval -> scheduled -> draft.
  {
    createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
    firstLine: null,
    postId: postDraftId,
    result: null,
    scheduledAt: null,
    socialAccountIds: [activeId],
    status: "draft" as const,
    tagIds: [],
  },
  {
    createdAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
    firstLine: "Holiday hours, waiting for approval",
    postId: postApprovalId,
    result: null,
    scheduledAt: DateTime.makeUnsafe("2026-12-10T10:00:00Z"),
    socialAccountIds: [activeId],
    status: "pendingApproval" as const,
    tagIds: [],
  },
  {
    createdAt: DateTime.makeUnsafe("2026-12-03T10:00:00Z"),
    firstLine: "Winter menu is out",
    postId: postScheduledId,
    result: null,
    scheduledAt: DateTime.makeUnsafe("2026-12-11T10:00:00Z"),
    socialAccountIds: [activeId],
    status: "scheduled" as const,
    tagIds: [],
  },
];

const sampleRoster = {
  accounts: {
    [activeId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Active Channel",
      handle: "@active",
      label: null,
      login: null,
      platform: "mastodon" as const,
      reconnectNeeded: false,
      status: "active" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [reconnectId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Reconnect Channel",
      handle: "@reconnect",
      label: null,
      login: null,
      platform: "facebook" as const,
      reconnectNeeded: true,
      status: "reconnectNeeded" as const,
      tokenExpiresAt: null,
      tokenRenews: false,
    },
    [disabledId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Disabled Channel",
      handle: "@disabled",
      label: null,
      login: null,
      platform: "instagram" as const,
      reconnectNeeded: false,
      status: "disabled" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [pendingId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Pending Channel",
      handle: "@pending",
      label: null,
      login: null,
      platform: "bluesky" as const,
      reconnectNeeded: false,
      status: "pending" as const,
      tokenExpiresAt: null,
      tokenRenews: true,
    },
    [disabledReconnectId]: {
      avatarUrl: null,
      connectedAt: null,
      displayName: "Disabled Reconnect Channel",
      handle: "@disabled-reconnect",
      label: null,
      login: null,
      platform: "x" as const,
      reconnectNeeded: true,
      status: "disabled" as const,
      tokenExpiresAt: null,
      tokenRenews: false,
    },
  },
};

const loadPostsScene = () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(PostsPage, {
      initialLayout: "list",
      initialTab: "all",
      locale: "en",
      workspaceId: wsId,
    });

    scene
      .loaded("posts", [{ cursor: null, entries: samplePosts }] as never)
      .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
      .loaded("today", CalendarDay.make("2026-12-07"));

    return scene;
  });

describe("PostsPage keyboard selection and pointer modality arbitration", () => {
  it.effect(
    "follows a view's address pushed while it stays mounted (G then S, the command menu)",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const scheduled = HtmlLocator.role("link", { name: "Scheduled" });

        scene
          .expect(HtmlLocator.role("link", { name: "All posts" }))
          .toHaveAttribute("aria-current", "page");

        // The address now names the scheduled view: App.ts keeps the instance
        // (its key has no view) and hands the page the address's view.
        scene
          .props((props: Parameters<typeof PostsPage>[1]["props"]) => ({
            ...props,
            initialStatus: "scheduled",
          }))
          // The subscription restarts on the address's view and sends it.
          .subscription(
            `posts-view-address:${JSON.stringify("list|scheduled||||||createdDesc|status|")}`,
            PostsListMsg.FollowedAddress({
              channelIds: [],
              groupBy: "status",
              layout: "list",
              outcome: "",
              queueIds: [],
              search: "",
              sort: "createdDesc",
              status: "",
              tab: "scheduled",
              tagIds: [],
            }),
          )
          .loaded("posts", [{ cursor: null, entries: samplePosts }] as never)
          .expect(scheduled)
          .toHaveAttribute("aria-current", "page");
      }),
  );

  it.effect(
    "handles browser Shift+J and Shift+K range selection, Escape anchor reset, Caps Lock, and tab switches",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const rows = HtmlLocator.role("option");
        const row0 = atIndex(rows, 0);
        const row1 = atIndex(rows, 1);
        const row2 = atIndex(rows, 2);
        const list = HtmlLocator.role("listbox");

        // Visual grouped order: row 0 = approval (0002), row 1 = scheduled (0003), row 2 = draft (0001).
        scene
          .expect(rows)
          .toHaveCount(3)
          .expect(row0)
          .toHaveText(/0002/u)
          .expect(row1)
          .toHaveText(/0003/u)
          .expect(row2)
          .toHaveText(/0001/u);

        // j and k move keyboard focus to the row they land on (INTERACTIONS.md,
        // Posts List); the browser journey checks which element has it.
        scene
          .fireDocument("keydown", { key: "j", shift: false })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(list)
          .toHaveAttributes({ "data-modality": "keyboard" })
          .expect(row0)
          .toHaveAttributes({ "data-active": "true", "data-selected": "false" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "false", "data-selected": "false" });

        // Browser sends uppercase "J" with shift: true for Shift+J.
        scene
          .fireDocument("keydown", { key: "J", shift: true })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(row0)
          .toHaveAttributes({ "data-active": "false", "data-selected": "true" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "false", "data-selected": "false" });

        // Extend once more with Shift+J to include the draft group row.
        scene
          .fireDocument("keydown", { key: "J", shift: true })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(row0)
          .toHaveAttributes({ "data-selected": "true" })
          .expect(row1)
          .toHaveAttributes({ "data-selected": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" });

        // Browser sends uppercase "K" with shift: true for Shift+K.
        scene
          .fireDocument("keydown", { key: "K", shift: true })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(row0)
          .toHaveAttributes({ "data-selected": "true" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "false", "data-selected": "false" });

        // Escape clears both selectedKeys and anchorKey while keeping activeKey on row 1.
        // Moving down with Caps Lock "J" (shift: false) to row 2 and pressing Shift+K WITHOUT pressing x
        // must select [row1, row2] from the fresh anchor at row 2 (not the stale row 0 anchor).
        scene
          .fireDocument("keydown", { key: "Escape" })
          .expect(row0)
          .toHaveAttributes({ "data-selected": "false" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "true", "data-selected": "false" })
          .fireDocument("keydown", { key: "J", shift: false })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(row2)
          .toHaveAttributes({ "data-active": "true" })
          .fireDocument("keydown", { key: "k", shift: true })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(row0)
          .toHaveAttributes({ "data-selected": "false" })
          .expect(row1)
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-selected": "true" });

        // Caps Lock "X" toggles selection on active row (row 1).
        scene
          .fireDocument("keydown", { key: "X", shift: false })
          .expect(row1)
          .toHaveAttributes({ "data-selected": "false" })
          .expect(row2)
          .toHaveAttributes({ "data-selected": "true" });

        // Switching tabs resets stale selection/activeKey so x, Shift+J, and o act on the visible draft row,
        // and replaces the address with the view's (no history entry, the page stays mounted).
        scene
          .click(HtmlLocator.role("link", { name: "Drafts" }))
          .expectExact(
            Router.replace(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspacePosts({
                  params: { workspaceId: wsId },
                  search: { status: "draft" },
                }),
                "en",
              ),
            ).pipe(Command.asNoop),
          )
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: [samplePosts[0]] }] as never)
          .expect(rows)
          .toHaveCount(1)
          .fireDocument("keydown", { key: "x", shift: false })
          .expect(atIndex(rows, 0))
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" })
          .fireDocument("keydown", { key: "o", shift: false })
          .expectExact(
            Router.push(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspacePostDetail({
                  params: { postId: postDraftId, workspaceId: wsId },
                }),
                "en",
              ),
            ),
          )
          .resolve(Router.Push, undefined as never);
      }),
  );

  it.effect(
    "blocks stationary hover in keyboard mode, unlocks on >=4px move or pointerdown, and ignores hover while context menu is open",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const rows = HtmlLocator.role("option");
        const row0 = atIndex(rows, 0);
        const row2 = atIndex(rows, 2);
        const list = HtmlLocator.role("listbox");

        // Press j to enter keyboard modality on row 0.
        scene
          .fireDocument("keydown", { key: "j", shift: false })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(list)
          .toHaveAttributes({ "data-modality": "keyboard" })
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" });

        // Stationary pointerenter on row 2 must NOT steal activeKey while modality is "keyboard".
        scene
          .fire(row2, "pointerenter")
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "false" });

        // First pointermove establishes origin; sub-threshold jitter (< 4px) stays in keyboard mode.
        scene
          .fire(list, "pointermove", { x: 100, y: 100 })
          .fire(list, "pointermove", { x: 101, y: 101 })
          .expect(list)
          .toHaveAttributes({ "data-modality": "keyboard" })
          .fire(row2, "pointerenter")
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" });

        // Moving >= 4px Manhattan distance restores pointer modality and allows hover to focus row 2.
        scene
          .fire(list, "pointermove", { x: 105, y: 100 })
          .expect(list)
          .toHaveAttributes({ "data-modality": "pointer" })
          .fire(row2, "pointerenter")
          .expect(row2)
          .toHaveAttributes({ "data-active": "true" })
          .expect(row0)
          .toHaveAttributes({ "data-active": "false" });

        // Re-enter keyboard mode via k, then verify pointerdown also restores pointer modality.
        scene
          .fireDocument("keydown", { key: "k", shift: false })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(list)
          .toHaveAttributes({ "data-modality": "keyboard" })
          .fire(list, "pointerdown")
          .expect(list)
          .toHaveAttributes({ "data-modality": "pointer" });

        // While a row's context menu is open in pointer mode, hovering another row must NOT steal activeKey.
        scene
          .childEmit(
            Menu,
            `post-ctx-${postApprovalId}`,
            MenuEvents.RequestedOpen({ reason: "trigger-press", triggerId: null }),
          )
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" })
          .fire(row2, "pointerenter")
          .expect(row0)
          .toHaveAttributes({ "data-active": "true" })
          .expect(row2)
          .toHaveAttributes({ "data-active": "false" });
      }),
  );
});

describe("PostsPage list in the accessibility tree", () => {
  it.effect(
    "owns only options, one of them the list's tab stop, and focus in a row makes it the active row",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const list = HtmlLocator.role("listbox");
        const rows = HtmlLocator.role("option");
        const row0 = atIndex(rows, 0);
        const row2 = atIndex(rows, 2);
        const tabStops = Locator.and(rows, Locator.attr("tabindex", "0"));
        // A focusable element with no role and no name between the listbox
        // and its options (the row menu's target once was one).
        const unnamedFocusable = Locator.inside(
          list,
          Locator.and(
            Locator.tag("div"),
            Locator.attr("tabindex"),
            Locator.not(Locator.attr("role")),
          ),
        );
        // A link reached by Tab: the posts' links but the tab stop row's
        // are out of the tab order.
        const tabbableLinks = Locator.inside(
          list,
          Locator.and(Locator.tag("a"), Locator.not(Locator.attr("tabindex", "-1"))),
        );

        // No row is active yet: the first is the tab stop.
        scene
          .expect(unnamedFocusable)
          .toBeAbsent()
          .expect(tabStops)
          .toHaveCount(1)
          .expect(row0)
          .toHaveAttributes({ "data-active": "false", tabindex: "0" })
          .expect(tabbableLinks)
          .toHaveCount(1);

        // Tab or a click puts focus in a row: it becomes the active row and
        // the tab stop.
        scene
          .fire(row2, "focusin")
          .expect(row2)
          .toHaveAttributes({ "data-active": "true", tabindex: "0" })
          .expect(row0)
          .toHaveAttribute("tabindex", "-1")
          .expect(tabStops)
          .toHaveCount(1)
          .expect(unnamedFocusable)
          .toBeAbsent();
      }),
  );

  it.effect(
    "keeps the tab stop on the row focus is in while the pointer makes another active",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const rows = HtmlLocator.role("option");
        const row0 = atIndex(rows, 0);
        const row2 = atIndex(rows, 2);
        const checkboxOf = (row: Locator.Locator) =>
          Locator.inside(row, HtmlLocator.role("checkbox"));

        // Focus in the first row, the pointer on the third: the third is
        // active, but Tab still goes from the focused row to its checkbox.
        scene
          .fire(row0, "focusin")
          .fire(row2, "pointerenter")
          .expect(row2)
          .toHaveAttribute("data-active", "true")
          .expect(row0)
          .toHaveAttribute("tabindex", "0")
          .expect(checkboxOf(row0))
          .toHaveAttribute("tabindex", "0")
          .expect(row2)
          .toHaveAttribute("tabindex", "-1")
          .expect(checkboxOf(row2))
          .toHaveAttribute("tabindex", "-1");

        // Focus leaves the list: the tab stop follows the active row again.
        scene
          .fire(row0, "focusout", { within: false })
          .expect(row2)
          .toHaveAttribute("tabindex", "0")
          .expect(row0)
          .toHaveAttribute("tabindex", "-1");
      }),
  );

  it.effect("gives focus to the row next to a draft discarded from its row menu", () =>
    Effect.gen(function* () {
      const scene = yield* loadPostsScene();
      const rows = HtmlLocator.role("option");
      // Shown as approval, scheduled, then the draft: the draft is last, so
      // the row before it takes focus.
      const scheduledRow = atIndex(rows, 1);

      scene
        .childEmit(Menu, `post-ctx-${postDraftId}`, MenuEvents.Picked({ value: "delete" }))
        .expect(HtmlLocator.role("alertdialog"))
        .toExist()
        .click(
          Locator.inside(
            HtmlLocator.role("alertdialog"),
            HtmlLocator.role("button", { name: "Discard the draft" }),
          ),
        )
        .expectHas(PublishingUI.DeletePost)
        .resolve(PublishingUI.DeletePost, {} as never)
        // Focus moves to that row as the list reads the posts again.
        .expectExact(
          HtmlCommand.Focus,
          HtmlCommand.ScrollIntoView,
          retryPostsListCmd,
          ShowToastCommand,
        )
        .resolve(HtmlCommand.Focus, { found: true })
        .resolve(HtmlCommand.ScrollIntoView, { found: true })
        .resolve(retryPostsListCmd, undefined as never)
        .resolve(ShowToastCommand, undefined as never)
        .expect(scheduledRow)
        .toHaveAttributes({ "data-active": "true", tabindex: "0" });
    }),
  );
});

describe("PostsPage group headers", () => {
  it.effect(
    "collapses a group under its header's chevron, so its rows hide and j skips them, and expands it again",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const rows = HtmlLocator.role("option");
        // The scheduled group's chevron (a filter elsewhere on the page is
        // also named Scheduled).
        const scheduled = Locator.and(
          HtmlLocator.role("button", { name: "Scheduled" }),
          Locator.attr("data-slot", "data-group-toggle"),
        );

        // Visual grouped order: approval (0002), scheduled (0003), draft (0001).
        scene
          .expect(rows)
          .toHaveCount(3)
          .expect(scheduled)
          .toHaveAttribute("aria-expanded", "true")
          .click(scheduled)
          .expect(scheduled)
          .toHaveAttribute("aria-expanded", "false")
          .expect(rows)
          .toHaveCount(2)
          .expect(atIndex(rows, 1))
          .toHaveText(/0001/u);

        // j lands on the approval row, then skips the folded scheduled group.
        scene
          .fireDocument("keydown", { key: "j", shift: false })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .fireDocument("keydown", { key: "j", shift: false })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(atIndex(rows, 1))
          .toHaveAttributes({ "data-active": "true" });

        scene
          .click(scheduled)
          .expect(scheduled)
          .toHaveAttribute("aria-expanded", "true")
          .expect(rows)
          .toHaveCount(3);
      }),
  );
});

describe("PostsPage folding a group", () => {
  const groupToggle = (name: string) =>
    Locator.and(
      HtmlLocator.role("button", { name }),
      Locator.attr("data-slot", "data-group-toggle"),
    );

  it.effect(
    "drops the folded group's rows from the selection and moves the cursor to the next row shown; unfolding selects nothing",
    () =>
      Effect.gen(function* () {
        const scene = yield* loadPostsScene();
        const rows = HtmlLocator.role("option");

        // j on the approval row (0002), Shift+J selects it and the scheduled
        // row (0003), the cursor on 0003.
        scene
          .fireDocument("keydown", { key: "j", shift: false })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .fireDocument("keydown", { key: "J", shift: true })
          .expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.ScrollIntoView, { found: true })
          .expect(atIndex(rows, 1))
          .toHaveAttributes({ "data-active": "true", "data-selected": "true" });

        // Folding Scheduled: 0003 leaves the selection, the cursor goes on to
        // the draft row (0001), and 0002 stays selected.
        scene
          .click(groupToggle("Scheduled"))
          .expect(rows)
          .toHaveCount(2)
          .expect(atIndex(rows, 0))
          .toHaveAttributes({ "data-active": "false", "data-selected": "true" })
          .expect(atIndex(rows, 1))
          .toHaveText(/0001/u)
          .expect(atIndex(rows, 1))
          .toHaveAttributes({ "data-active": "true", "data-selected": "false" });

        // Unfolding shows 0003 again, not selected.
        scene
          .click(groupToggle("Scheduled"))
          .expect(rows)
          .toHaveCount(3)
          .expect(atIndex(rows, 1))
          .toHaveText(/0003/u)
          .expect(atIndex(rows, 1))
          .toHaveAttributes({ "data-active": "false", "data-selected": "false" });
      }),
  );

  it.effect("keeps Escape bound with every group folded: it closes the inspector", () =>
    Effect.gen(function* () {
      const scene = yield* loadPostsScene();
      const inspector = Locator.attr("data-slot", "inspector-pane");

      scene
        .click(Locator.text("POST-0002", { exact: true }))
        .expect(inspector)
        .toExist()
        .click(groupToggle("Needs approval"))
        .click(groupToggle("Scheduled"))
        .click(groupToggle("Drafts"))
        .expect(HtmlLocator.role("option"))
        .toBeAbsent()
        .fireDocument("keydown", { key: "Escape" })
        .expect(inspector)
        .toBeAbsent();
    }),
  );
});

describe("PostsPage calendar layout", () => {
  it.effect(
    "draws a month as a table, filters by several channels from the Filter popover, and switches to a week",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(PostsPage, {
          initialLayout: "calendar",
          initialTab: "all",
          locale: "en",
          workspaceId: wsId,
        });

        scene
          .loaded("posts", [{ cursor: null, entries: samplePosts }] as never)
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("today", CalendarDay.make("2026-12-07"));

        // Each post is a `CalendarEvent` child, one per list item of its day.
        const events = Locator.inside(
          Locator.attr("data-slot", "calendar-day-events"),
          Locator.tag("li"),
        );
        const cells = Locator.attr("data-slot", "calendar-day-cell");

        // December 2026 from Monday, November 30: six weeks, today marked,
        // the three posts on their days, no chip row of channels.
        scene
          .expect(HtmlLocator.role("table"))
          .toHaveCount(1)
          .expect(HtmlLocator.role("columnheader"))
          .toHaveCount(7)
          .expect(cells)
          .toHaveCount(42)
          .expect(Locator.attr("aria-current", "date"))
          .toHaveCount(1)
          .expect(events)
          .toHaveCount(3);

        // The channel filter lives in the Filter popover: several channels
        // at once, cleared from there.
        const channel = (name: string, pressed: boolean) =>
          Locator.and(
            HtmlLocator.role("button", { name }),
            Locator.attr("aria-pressed", pressed ? "true" : "false"),
          );
        const active = (pressed: boolean) => channel("Active Channel", pressed);

        scene
          .childEmit(IconPopover, "posts-filter-popover", IconPopoverEvents.RequestedOpen())
          .loaded("shelf", { cursor: 1, state: Option.none() } as never)
          .expect(HtmlLocator.role("group", { name: tr.t("Posts.Calendar.filterChannelsLabel") }))
          .toExist()
          .click(active(false))
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: samplePosts }] as never)
          .expect(active(true))
          .toExist()
          .click(channel("Reconnect Channel", false))
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: samplePosts }] as never)
          .expect(channel("Reconnect Channel", true))
          .toExist()
          .expect(Locator.attr("data-slot", "active-filters-bar"))
          .toHaveCount(1)
          .click(HtmlLocator.role("button", { name: tr.t("Posts.Calendar.clearFilters") }))
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: samplePosts }] as never)
          .expect(Locator.attr("data-slot", "active-filters-bar"))
          .toHaveCount(0);

        // The week the month starts in (from November 30): the draft written
        // on December 1, alone.
        scene
          .childEmit(
            ToggleGroup,
            `calendar-view-${wsId}`,
            ToggleGroupEvents.Toggled({ value: ["week"] }),
          )
          .expect(cells)
          .toHaveCount(7)
          .expect(events)
          .toHaveCount(1);
      }),
  );
});

describe("ChannelsPage reconnectNeeded / disabled / pending status handling", () => {
  it.effect(
    "renders distinct status badges, guards pending actions, aligns views with viewOfChannel, and sends exact toggle payloads",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(ChannelsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        const status = (label: string) =>
          Locator.inside(
            Locator.attr("data-slot", "data-row-status"),
            Locator.text(label, { exact: true }),
          );

        // One status per row: both turned-off channels read "Turned off"
        // (the one whose token was refused meanwhile too), the refused one
        // "Reconnect needed", the waiting one "Waiting for room".
        scene
          .expect(status("Turned off"))
          .toHaveCount(2)
          .expect(status("Reconnect needed"))
          .toHaveCount(1)
          .expect(status("Waiting for room"))
          .toHaveCount(1)
          .expect(status("Connected"))
          .toHaveCount(1);

        // A Reconnect pill only where the platform refused the token, its
        // address unchanged; none on the healthy or the waiting channel.
        scene
          .expect(HtmlLocator.role("link", { name: "Reconnect Reconnect Channel on Facebook" }))
          .toHaveAttributes({
            href: `/${wsId}/channels/new/facebook?reconnect=${reconnectId}`,
          })
          .expect(HtmlLocator.role("link", { name: "Reconnect Disabled Reconnect Channel on X" }))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "Reconnect Active Channel on Mastodon" }))
          .toBeAbsent()
          .expect(HtmlLocator.role("link", { name: "Reconnect Pending Channel on Bluesky" }))
          .toBeAbsent();

        // Turned-off rows offer Turn on as a pill, which sends EnableAccount
        // with the exact accountId.
        const turnOnButtons = HtmlLocator.role("button", { name: /^Turn on / });
        scene
          .expect(turnOnButtons)
          .toHaveCount(2)
          .click(HtmlLocator.role("button", { name: "Turn on Disabled Channel" }))
          // The pill goes once the channel is on, so focus moves to the
          // row's ⋯ with it.
          .expectExact(
            Command.match(
              SocialAccountsUI.EnableAccount.make({ input: { accountId: disabledId } }),
              { onFailure: () => null, onSuccess: () => null },
            ),
            HtmlCommand.Focus,
          )
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(SocialAccountsUI.EnableAccount, {
            _tag: "CommandDone",
          } as never);

        // Turn off is in the row's ⋯ menu, and its context menu picks the
        // same items: both send DisableAccount with the exact accountId.
        scene
          .childEmit(Menu, `channel-menu-${reconnectId}`, MenuEvents.Picked({ value: "turnOff" }))
          .expectExact(
            Command.match(
              SocialAccountsUI.DisableAccount.make({ input: { accountId: reconnectId } }),
              { onFailure: () => null, onSuccess: () => null },
            ),
          )
          .resolve(SocialAccountsUI.DisableAccount, {
            _tag: "CommandDone",
          } as never)
          .childEmit(Menu, `channel-ctx-${activeId}`, MenuEvents.Picked({ value: "turnOff" }))
          .expectExact(
            Command.match(
              SocialAccountsUI.DisableAccount.make({ input: { accountId: activeId } }),
              { onFailure: () => null, onSuccess: () => null },
            ),
          )
          .resolve(SocialAccountsUI.DisableAccount, {
            _tag: "CommandDone",
          } as never);

        // Reconnect from the menu opens the platform's sign-in for the account.
        scene
          .childEmit(Menu, `channel-menu-${activeId}`, MenuEvents.Picked({ value: "reconnect" }))
          .expectExact(
            Router.push(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspaceChannelsNewPlatform({
                  params: { platform: "mastodon", workspaceId: wsId },
                  search: { reconnect: activeId },
                }),
                "en",
              ),
            ).pipe(Command.asNoop),
          )
          .resolve(Router.Push, "navigated");

        // Rename and Disconnect from the menu open their dialogs, and send nothing.
        scene
          .childEmit(Menu, `channel-menu-${activeId}`, MenuEvents.Picked({ value: "rename" }))
          .expect(HtmlLocator.role("dialog", { name: "Rename @active" }))
          .toExist()
          .click(
            Locator.inside(
              HtmlLocator.role("dialog"),
              HtmlLocator.role("button", { name: "Cancel" }),
            ),
          )
          .expect(HtmlLocator.role("dialog", { name: "Rename @active" }))
          .toBeAbsent()
          .childEmit(Menu, `channel-ctx-${activeId}`, MenuEvents.Picked({ value: "disconnect" }))
          .expect(HtmlLocator.role("alertdialog"))
          .toExist()
          .click(
            Locator.inside(
              HtmlLocator.role("alertdialog"),
              HtmlLocator.role("button", { name: "Disconnect" }),
            ),
          )
          .expectExact(
            Command.match(
              SocialAccountsUI.DisconnectAccount.make({ input: { accountId: activeId } }),
              { onFailure: () => null, onSuccess: () => null },
            ),
          )
          // Once it is gone, focus moves to the next row's ⋯.
          .resolve(SocialAccountsUI.DisconnectAccount, {
            _tag: "Disconnected",
            focusAfter: reconnectId,
          } as never)
          .expectExact(HtmlCommand.Focus)
          .resolve(HtmlCommand.Focus, { found: true });

        // "Needs attention" view matches canonical viewOfChannel: reconnectNeeded + pending, NOT disabled+reconnectNeeded.
        scene
          .click(
            HtmlLocator.role("link", {
              name: "Needs reconnecting",
            }),
          )
          .expectExact(
            Router.replace(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspaceChannels({
                  params: { workspaceId: wsId },
                  search: { view: "attention" },
                }),
                "en",
              ),
            ).pipe(Command.asNoop),
          )
          .resolve(Router.Replace, "navigated")
          .expect(Locator.text("Reconnect Channel", { exact: true }))
          .toExist()
          .expect(Locator.text("Pending Channel", { exact: true }))
          .toExist()
          .expect(Locator.text("Disabled Reconnect Channel", { exact: true }))
          .toBeAbsent()
          .expect(Locator.text("Disabled Channel", { exact: true }))
          .toBeAbsent()
          .expect(Locator.text("Active Channel", { exact: true }))
          .toBeAbsent();

        // "Turned off" view matches canonical viewOfChannel: disabled channels only.
        scene
          .click(
            HtmlLocator.role("link", {
              name: "Turned off",
            }),
          )
          .expectExact(
            Router.replace(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspaceChannels({
                  params: { workspaceId: wsId },
                  search: { view: "off" },
                }),
                "en",
              ),
            ).pipe(Command.asNoop),
          )
          .resolve(Router.Replace, "navigated")
          .expect(Locator.text("Disabled Channel", { exact: true }))
          .toExist()
          .expect(Locator.text("Disabled Reconnect Channel", { exact: true }))
          .toExist()
          .expect(Locator.text("Pending Channel", { exact: true }))
          .toBeAbsent()
          .expect(Locator.text("Reconnect Channel", { exact: true }))
          .toBeAbsent()
          .expect(Locator.text("Active Channel", { exact: true }))
          .toBeAbsent();
      }),
  );

  it.effect(
    "NewChannelPage heads a platform's page with its name and features, puts Connect in the meta row, and starts the sign-in",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(NewChannelPage, {
          locale: "en",
          platform: "bluesky",
          reconnectAccountId: null,
          workspaceId: wsId,
        });

        scene
          .expect(HtmlLocator.role("heading", { name: "Bluesky" }))
          .toExist()
          .expect(Locator.text(tr.t("ChannelsPage.catalogue.features"), { exact: true }))
          .toExist();

        scene.expectHas(loadConnectablesCmd).resolve(loadConnectablesCmd, {
          _tag: "ConnectablesLoaded",
          connectables: [{ logins: [], platform: "bluesky", server: false, signIn: "page" }],
        } as never);

        const connect = HtmlLocator.role("button", { name: "Connect Bluesky" });

        scene
          .expect(connect)
          .toExist()
          .expect(HtmlLocator.role("textbox"))
          .toBeAbsent()
          .click(connect)
          .expectHas(StartChannelConnectCommand)
          .expect(HtmlLocator.role("button", { name: tr.t("PlatformConnect.connecting") }))
          .toBeDisabled()
          .resolve(StartChannelConnectCommand, {
            _tag: "ConnectFailed",
            message: "Too many attempts. Try again in a minute.",
          } as never)
          .expect(Locator.text("Too many attempts. Try again in a minute."))
          .toExist()
          .expect(connect)
          .toExist();
      }),
  );

  it.effect(
    "NewChannelPage puts a server's field and Connect in a form, and says when the server doesn't connect the platform",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(NewChannelPage, {
          locale: "en",
          platform: "mastodon",
          reconnectAccountId: reconnectId,
          workspaceId: wsId,
        });

        scene.expectHas(loadConnectablesCmd).resolve(loadConnectablesCmd, {
          _tag: "ConnectablesLoaded",
          connectables: [{ logins: [], platform: "mastodon", server: true, signIn: "page" }],
        } as never);

        const connect = HtmlLocator.role("button", { name: "Connect Mastodon" });

        scene
          .expect(HtmlLocator.role("textbox", { name: tr.t("ChannelsPage.instance") }))
          .toExist()
          .expect(connect)
          .toHaveCount(1)
          .expect(connect)
          .toHaveAttribute("type", "submit")
          .type(
            HtmlLocator.role("textbox", { name: tr.t("ChannelsPage.instance") }),
            "social.example",
          )
          .click(connect)
          // Reconnect mode: the sign-in carries the account to reconnect and the server.
          .expectHas(
            StartChannelConnectCommand.make({
              locale: "en",
              login: null,
              platform: "mastodon",
              reconnectAccountId: reconnectId,
              server: "social.example",
              workspaceId: wsId,
            }),
          )
          .resolve(StartChannelConnectCommand, { _tag: "ConnectFailed", message: "" } as never);

        const missing = yield* HtmlScene.make(NewChannelPage, {
          locale: "en",
          platform: "pinterest",
          reconnectAccountId: null,
          workspaceId: wsId,
        });

        missing.expectHas(loadConnectablesCmd).resolve(loadConnectablesCmd, {
          _tag: "ConnectablesLoaded",
          connectables: [],
        } as never);

        missing
          .expect(HtmlLocator.role("heading", { name: "Pinterest" }))
          .toExist()
          .expect(Locator.text(tr.t("ChannelsPage.errors.notConfigured")))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Connect Pinterest" }))
          .toBeAbsent();
      }),
  );

  it.effect(
    "NewChannelPage shows a secret platform's labelled fields in a form whose submit waits for the secret",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(NewChannelSecretForm, {
          locale: "en",
          needsServer: false,
          platform: "devto",
          platformDisplayName: "DEV",
          rawPlatform: "devto",
          reconnectAccountId: null,
          workspaceId: wsId,
        });

        scene
          .expect(HtmlLocator.label(tr.t("ChannelsPage.handle")))
          .toExist()
          .expect(HtmlLocator.label(tr.t("ChannelsPage.secret.secret", { platform: "devto" })))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Connect DEV" }))
          .toBeDisabled();
      }),
  );

  it.effect(
    "NewChannelPage renders LinkedIn profile/page labels and scopes connecting state to the clicked login only",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(NewChannelPage, {
          locale: "en",
          platform: "linkedin",
          reconnectAccountId: null,
          workspaceId: wsId,
        });

        scene.expectHas(loadConnectablesCmd).resolve(loadConnectablesCmd, {
          _tag: "ConnectablesLoaded",
          connectables: [
            {
              logins: ["linkedinProfile", "linkedinPage"],
              platform: "linkedin",
              server: false,
              signIn: "page",
            },
          ],
        } as never);

        const profileLabel = tr.t("LinkedInChannels.connect", { connection: "linkedinProfile" });
        const pageLabel = tr.t("LinkedInChannels.connect", { connection: "linkedinPage" });
        const connectingLabel = tr.t("LinkedInChannels.connecting");

        const profileBtn = HtmlLocator.role("button", { name: profileLabel });
        const pageBtn = HtmlLocator.role("button", { name: pageLabel });

        scene
          .expect(Locator.text("LinkedIn", { exact: true }))
          .toExist()
          .expect(profileBtn)
          .toExist()
          .expect(pageBtn)
          .toExist()
          .expect(
            Locator.text(tr.t("LinkedInChannels.description", { connection: "linkedinProfile" })),
          )
          .toExist()
          .expect(
            Locator.text(tr.t("LinkedInChannels.description", { connection: "linkedinPage" })),
          )
          .toExist();

        // Clicking profile connect puts ONLY the profile button in connecting state;
        // the company pages button stays disabled with its original label (not "Opening…").
        scene
          .click(profileBtn)
          .expectHas(StartChannelConnectCommand)
          .expect(HtmlLocator.role("button", { name: connectingLabel }))
          .toHaveCount(1)
          .expect(HtmlLocator.role("button", { name: connectingLabel }))
          .toBeDisabled()
          .expect(pageBtn)
          .toExist()
          .expect(pageBtn)
          .toBeDisabled();

        // When OAuth start fails, both buttons re-enable with their original labels.
        scene
          .resolve(StartChannelConnectCommand, {
            _tag: "ConnectFailed",
            message: "Unable to start LinkedIn sign-in",
          } as never)
          .expect(HtmlLocator.role("button", { name: connectingLabel }))
          .toBeAbsent()
          .expect(profileBtn)
          .toExist()
          .expect(pageBtn)
          .toExist();
      }),
  );

  it.effect(
    "PostsPage separates failed/published/cancelled groups, supports flat ordering, and renders removable filter chips",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const failedId = PostId.make("pst_00000000000000000000000000000004");
        const publishedId = PostId.make("pst_00000000000000000000000000000005");
        const cancelledId = PostId.make("pst_00000000000000000000000000000006");

        const scene = yield* HtmlScene.make(PostsPage, {
          initialChannel: null,
          initialGroupBy: null,
          initialLayout: "list",
          initialOutcome: null,
          initialQuery: null,
          initialQueue: null,
          initialSort: null,
          initialStatus: null,
          initialTab: "all",
          initialTag: null,
          locale: "en",
          workspaceId: wsId,
        });

        const allEntries = [
          {
            createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
            postId: failedId,
            result: "failed" as const,
            scheduledAt: null,
            socialAccountIds: [activeId],
            status: "finished" as const,
            tagIds: [],
          },
          {
            createdAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
            postId: publishedId,
            result: "published" as const,
            scheduledAt: null,
            socialAccountIds: [reconnectId],
            status: "finished" as const,
            tagIds: [],
          },
          {
            createdAt: DateTime.makeUnsafe("2026-12-03T10:00:00Z"),
            postId: cancelledId,
            result: null,
            scheduledAt: null,
            socialAccountIds: [activeId],
            status: "cancelled" as const,
            tagIds: [],
          },
        ];

        scene
          .loaded("posts", [{ cursor: null, entries: allEntries }] as never)
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("today", CalendarDay.make("2026-12-08"));

        // Default status grouping separates Attention, Published, and Cancelled cleanly.
        scene
          .expect(Locator.text(tr.t("Lists.attention")))
          .toExist()
          .expect(Locator.text(tr.t("Posts.outcome", { outcome: "published" })))
          .toExist()
          .expect(Locator.text(tr.t("Posts.status", { status: "cancelled" })))
          .toExist();

        // Display popover switches to flat ordering (groupBy: none) and oldest-first (createdAsc).
        const rows = HtmlLocator.role("option");

        scene
          .childEmit(IconPopover, "posts-display-popover", IconPopoverEvents.RequestedOpen())
          .childEmit(
            PopoverSelect,
            "posts-display-grouping",
            PopoverSelectEvents.Picked({ value: "none" }),
          )
          .resolve(Router.Replace, "navigated")
          .expect(Locator.attr("data-slot", "data-group-header"))
          .toHaveCount(0)
          .expect(atIndex(rows, 0))
          .toHaveText(/0006/u)
          .click(
            HtmlLocator.role("button", {
              name: tr.t("Lists.direction", { direction: "desc" }),
            }),
          )
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: allEntries }] as never)
          .expect(atIndex(rows, 0))
          .toHaveText(/0004/u);

        // Filter popover narrows by channel and surfaces a removable chip in active-filters-bar.
        scene
          .childEmit(IconPopover, "posts-filter-popover", IconPopoverEvents.RequestedOpen())
          .loaded("shelf", { cursor: 1, state: Option.none() } as never)
          .click(HtmlLocator.role("button", { name: "Reconnect Channel" }))
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: [allEntries[1]] }] as never)
          .expect(Locator.attr("data-slot", "active-filters-bar"))
          .toExist()
          .expect(rows)
          .toHaveCount(1)
          .expect(atIndex(rows, 0))
          .toHaveText(/0005/u)
          .click(
            HtmlLocator.role("button", {
              name: tr.t("Lists.remove", { property: tr.t("Posts.List.channel") }),
            }),
          )
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: allEntries }] as never)
          .expect(rows)
          .toHaveCount(3);
      }),
  );

  it.effect(
    "PostsPage keeps the page empty state for a workspace with no post, not for drafts an order by time leaves out",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(PostsPage, {
          initialChannel: null,
          initialGroupBy: null,
          initialLayout: "list",
          initialOutcome: null,
          initialQuery: null,
          initialQueue: null,
          initialSort: "scheduledDesc",
          initialStatus: null,
          initialTab: "all",
          initialTag: null,
          locale: "en",
          workspaceId: wsId,
        });
        const draft = {
          createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
          postId: PostId.make("pst_00000000000000000000000000000007"),
          result: null,
          scheduledAt: null,
          socialAccountIds: [activeId],
          status: "draft" as const,
          tagIds: [],
        };
        const noPosts = HtmlLocator.role("heading", { name: tr.t("Posts.List.emptyTitle") });
        const noScheduled = HtmlLocator.role("heading", {
          name: tr.t("Posts.List.emptyView", { view: "scheduled" }),
        });

        // Only drafts, ordered by time: they have no time, so the list shows
        // none, and says why instead of claiming there are no posts.
        scene
          .loaded("posts", [{ cursor: null, entries: [draft] }] as never)
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("today", CalendarDay.make("2026-12-08"))
          .expect(noPosts)
          .toBeAbsent()
          .expect(Locator.attr("data-variant", "page"))
          .toBeAbsent()
          .expect(noScheduled)
          .toExist()
          .expect(Locator.text(tr.t("Posts.List.unscheduledEmpty")))
          .toExist();

        // Ordering by creation brings the draft back.
        scene
          .click(HtmlLocator.role("button", { name: tr.t("Posts.List.orderByCreation") }))
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: [draft] }] as never)
          .expect(noScheduled)
          .toBeAbsent()
          .expect(HtmlLocator.role("option"))
          .toHaveCount(1);

        // A workspace with no post at all: the page empty state.
        scene
          .loaded("posts", [{ cursor: null, entries: [] }] as never)
          .expect(noPosts)
          .toExist()
          .expect(Locator.attr("data-variant", "page"))
          .toExist();
      }),
  );

  it.effect("ChannelsPage Filter and Display popovers filter by platform and reorder by name", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const scene = yield* HtmlScene.make(ChannelsPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

      const rows = Locator.attr("data-slot", "data-row");

      // Reorder channels by Name descending via Display popover -> Reconnect comes before Active.
      scene
        .childEmit(IconPopover, "channels-display-popover", IconPopoverEvents.RequestedOpen())
        .childEmit(
          PopoverSelect,
          "channels-display-order",
          PopoverSelectEvents.Picked({ value: "name" }),
        )
        .resolve(Router.Replace, "navigated")
        .click(
          HtmlLocator.role("button", {
            name: tr.t("Lists.direction", { direction: "asc" }),
          }),
        )
        .resolve(Router.Replace, "navigated")
        .expect(atIndex(rows, 0))
        .toHaveText(/Reconnect Channel/u);

      // Filter popover narrows to Mastodon only and exposes a removable chip.
      scene
        .childEmit(IconPopover, "channels-filter-popover", IconPopoverEvents.RequestedOpen())
        .click(
          HtmlLocator.role("button", {
            name: tr.t("ChannelsPage.platform", { platform: "mastodon" }),
          }),
        )
        .resolve(Router.Replace, "navigated")
        .expect(Locator.attr("data-slot", "active-filters-bar"))
        .toExist()
        .expect(rows)
        .toHaveCount(1)
        .expect(atIndex(rows, 0))
        .toHaveText(/Active Channel/u);
    }),
  );

  it.effect("ChannelsPage sets aria-busy on its loading skeleton wrapper", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ChannelsPage, {
        locale: "en",
        workspaceId: wsId,
      });

      scene
        .keepPending("roster")
        .expect(Locator.attr("data-slot", "channels-skeleton"))
        .toHaveAttribute("aria-busy", "true");
    }),
  );

  it.effect(
    "PostsPage preserves the delete-confirm dialog title while closing so it never flips mid-fade",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(PostsPage, {
          initialLayout: "list",
          initialTab: "all",
          locale: "en",
          workspaceId: wsId,
        });

        scene
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("posts", [{ cursor: null, entries: samplePosts }] as never)
          .keepPending("today");

        // Open delete confirm for a draft via row context menu.
        scene
          .childEmit(Menu, `post-ctx-${postDraftId}`, MenuEvents.Picked({ value: "delete" }))
          .expect(HtmlLocator.role("alertdialog", { name: tr.t("Posts.Composer.discardTitle") }))
          .toExist();

        // Dismissing clears `bulkConfirm`, while `lastBulkConfirm` preserves the discard title while Dialog stays mounted during fade-out.
        scene
          .childEmit(
            Dialog,
            "posts-bulk-confirm",
            DialogEvents.RequestedClose({ reason: "close-press" }),
          )
          .givenChild(Dialog, "posts-bulk-confirm", {
            closeMethod: null,
            mounted: true,
            nestedOpen: 0,
            openMethod: null,
            reason: null,
            started: true,
            trigger: null,
          })
          .expect(Locator.text(tr.t("Posts.Composer.discardTitle")))
          .toExist()
          .expect(Locator.text(tr.t("Posts.Selection.cancelTitle", { count: 1 })))
          .toBeAbsent();
      }),
  );

  it.effect(
    "PostsPage sends statuses=['scheduled','publishing'] on Scheduled tab, syncs tab aria-current from Filter popover, builds tab URLs from live model, resolves Tag/Queue names, hides orphan headings with Lists.noMatch, and prevents Calendar->List filter resurrection",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const listInputs: unknown[] = [];
        const tagId = "tag_00000000000000000000000000000001";
        const queueId = "que_00000000000000000000000000000001";
        const publishingPost = {
          createdAt: DateTime.makeUnsafe("2026-12-06T09:00:00Z"),
          firstLine: "In-flight publishing post",
          postId: PostId.make("post_publishing_inflight_01"),
          queueId: null,
          result: null,
          scheduledAt: DateTime.makeUnsafe("2026-12-07T09:00:00Z"),
          socialAccountIds: [activeId],
          status: "publishing" as const,
          tagIds: [],
          workspaceId: wsId,
        };

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          Router.memory({ routes: AppRoute, url: `/${wsId}/posts` }),
          PublishingUI.List.toLayer(
            Effect.succeed(({ input }) =>
              Effect.sync(() => {
                listInputs.push(input);
                const allRows = [
                  ...samplePosts.map((post) => ({
                    ...post,
                    queueId: null,
                    workspaceId: wsId,
                  })),
                  publishingPost,
                ];
                const entries = allRows.filter((row) => {
                  if (input.status !== undefined && row.status !== input.status) {
                    return false;
                  }

                  if (input.statuses !== undefined && !input.statuses.includes(row.status)) {
                    return false;
                  }

                  return true;
                });

                return {
                  cursor: null,
                  entries,
                };
              }),
            ),
          ),
          PublishingUI.Shelf.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  defaultQueue: null,
                  defaultSignatures: [],
                  endedFollowUpRule: [],
                  endedRecyclingRule: [],
                  feed: [],
                  followUpRule: [],
                  queue: [queueId],
                  recyclingRule: [],
                  set: [],
                  signature: [],
                  tag: [tagId],
                }),
              } as never),
            ),
          ),
          PublishingUI.TagCard.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Kept",
                  colour: "blue",
                  name: "Launch Campaign",
                  workspaceId: wsId,
                }),
              } as never),
            ),
          ),
          PublishingUI.Timetable.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Kept",
                  held: [],
                  name: "Morning Queue",
                  socialAccountIds: [],
                  timeZone: "UTC",
                  week: [],
                  workspaceId: wsId,
                }),
              } as never),
            ),
          ),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
          CurrentCalendarDayQuery.toLayer(
            Effect.succeed(() => Effect.succeed(CalendarDay.make("2026-12-07"))),
          ),
          PublishingUI.CancelPost.toLayer(Effect.succeed(() => Effect.die("unused"))),
          PublishingUI.DeletePost.toLayer(Effect.succeed(() => Effect.die("unused"))),
          PublishingUI.UnschedulePost.toLayer(Effect.succeed(() => Effect.die("unused"))),
          ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostsPage, {
            defaultLayout: "list",
            initialLayout: "list",
            initialTab: "all",
            locale: "en",
            workspaceId: wsId,
          });

          // 1. Clicking Scheduled tab sends server-side statuses: ["scheduled", "publishing"] (never single status: "scheduled").
          yield* play.click(
            HtmlLocator.role("link", { name: tr.t("Posts.List.view", { view: "scheduled" }) }),
          );
          const scheduledInput = listInputs.at(-1) as
            | { readonly status?: string; readonly statuses?: readonly string[] }
            | undefined;
          assert.strictEqual(scheduledInput?.status, undefined);
          assert.deepStrictEqual(scheduledInput?.statuses, ["scheduled", "publishing"]);
          yield* play.expect(Locator.attr("data-slot", "data-row")).toHaveCount(2);
          yield* play
            .expect(Locator.attr("href", `/${wsId}/posts/${publishingPost.postId}`))
            .toExist();
          yield* play
            .expect(
              HtmlLocator.role("link", { name: tr.t("Posts.List.view", { view: "scheduled" }) }),
            )
            .toHaveAttribute("aria-current", "page");

          // 2. Filtering by Finished in Filter popover clears aria-current on all view tabs.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.List.filters") }));
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("Posts.status", { status: "finished" }) }),
          );
          yield* play
            .expect(HtmlLocator.role("link", { name: tr.t("Posts.List.title") }))
            .toHaveAttribute("aria-current", false);

          // 3. Filtering by Tag & Queue resolves human names (never raw .slice(-6) IDs),
          //    and Filter popover footer uses unified "Clear filters" label.
          yield* play.click(HtmlLocator.role("button", { name: "Launch Campaign" }));
          yield* play.click(HtmlLocator.role("button", { name: "Morning Queue" }));
          yield* play.expect(Locator.text("Launch Campaign")).toExist();
          yield* play.expect(Locator.text("Morning Queue")).toExist();
          yield* play
            .expect(
              Locator.inside(
                Locator.attr("data-slot", "filter-popover-footer"),
                HtmlLocator.role("button", { name: tr.t("Lists.clearFilters") }),
              ),
            )
            .toExist();

          // 3b. Filter popover search with no matches hides orphan Tag/Queue headings and renders Lists.noMatch.
          const popoverSearch = Locator.inside(
            Locator.attr("data-slot", "filter-popover"),
            HtmlLocator.role("searchbox", { name: tr.t("Lists.filter") }),
          );
          yield* play.type(popoverSearch, "zzz-no-filter-match");
          yield* play
            .expect(
              Locator.inside(
                Locator.attr("data-slot", "filter-popover"),
                Locator.attr("data-slot", "filter-section"),
              ),
            )
            .toHaveCount(0);
          yield* play
            .expect(
              Locator.inside(
                Locator.attr("data-slot", "filter-popover"),
                Locator.text(tr.t("Lists.noMatch", { query: "zzz-no-filter-match" })),
              ),
            )
            .toExist();
          yield* play.type(popoverSearch, "");

          // 4. Switching to Drafts tab preserves live tag/queue filters.
          yield* play.click(
            HtmlLocator.role("link", { name: tr.t("Posts.List.view", { view: "drafts" }) }),
          );
          yield* play
            .expect(HtmlLocator.role("link", { name: tr.t("Posts.List.view", { view: "drafts" }) }))
            .toHaveAttribute("aria-current", "page");
          yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toExist();

          // 5. Switch to Calendar: list-only tabs hide, Display marks non-default layout,
          //    Calendar active-filters-bar renders resolved Tag/Queue chips, and clearing in
          //    Calendar stays cleared when switching back to List.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.display") }));
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("Posts.List.layoutCalendar") }),
          );
          yield* play
            .expect(HtmlLocator.role("navigation", { name: tr.t("Posts.List.views") }))
            .toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Lists.display") }))
            .toHaveAttribute("aria-description", tr.t("Lists.customDisplay"));
          yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toExist();

          yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.clear") }));
          yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toBeAbsent();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.display") }));
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Posts.List.layoutList") }));
          yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Lists.display") }))
            .toHaveAttribute("aria-description", false);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ChannelsPage syncs filters to URL via Router.replace and updates mounted state on FollowedAddress",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(ChannelsPage, {
          locale: "en",
          workspaceId: wsId,
        });

        scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        scene
          .childEmit(IconPopover, "channels-filter-popover", IconPopoverEvents.RequestedOpen())
          .click(
            HtmlLocator.role("button", {
              name: tr.t("ChannelsPage.platform", { platform: "mastodon" }),
            }),
          )
          .resolve(Router.Replace, "navigated")
          .expect(Locator.attr("data-slot", "active-filters-bar"))
          .toExist();

        scene
          .props((props: Parameters<typeof ChannelsPage>[1]["props"]) => ({
            ...props,
            initialPlatform: null,
            initialView: "off",
          }))
          .subscription(`channels-address:${JSON.stringify("off||||added|asc|")}`, {
            _tag: "FollowedAddress",
            categories: [],
            direction: "asc",
            features: [],
            order: "added",
            platforms: [],
            search: "",
            view: "off",
          } as never)
          .expect(Locator.attr("data-slot", "active-filters-bar"))
          .toBeAbsent()
          .expect(
            HtmlLocator.role("link", { name: tr.t("ChannelsPage.list.view", { view: "off" }) }),
          )
          .toHaveAttribute("aria-current", "page");
      }),
  );

  it.effect(
    "PostsPage Calendar keeps unknown channel/tag/queue IDs removable, preserves WorkspaceCalendar and unmarked Display on /:ws/calendar, preserves List state across List->Calendar->List, and clears ?q= when removing the search chip",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const calendarScene = yield* HtmlScene.make(PostsPage, {
          defaultLayout: "calendar",
          initialChannel: "acc_deleted_99",
          initialLayout: "calendar",
          initialQuery: "spring",
          initialQueue: "queue_deleted_99",
          initialTab: "all",
          initialTag: "tag_deleted_99",
          locale: "en",
          workspaceId: wsId,
        });

        calendarScene
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("shelf", {
            cursor: 1,
            state: Option.some({
              defaultQueue: null,
              defaultSignatures: [],
              endedFollowUpRule: [],
              endedRecyclingRule: [],
              feed: [],
              followUpRule: [],
              queue: [],
              recyclingRule: [],
              set: [],
              signature: [],
              tag: [],
            }),
          } as never)
          .loaded("posts", [{ cursor: null, entries: [] }] as never)
          .loaded("today", CalendarDay.make("2026-12-07"));

        // Unknown deep-linked channel/tag/queue IDs remain visible as removable chips + marked Filter + Clear filters.
        calendarScene
          .expect(Locator.attr("data-slot", "active-filters-bar"))
          .toExist()
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "active-filters-bar"),
              Locator.text(tr.t("Posts.List.unknownChannel")),
            ),
          )
          .toExist()
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "active-filters-bar"),
              Locator.text(tr.t("Posts.List.unknownTag")),
            ),
          )
          .toExist()
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "active-filters-bar"),
              Locator.text(tr.t("Posts.List.unknownQueue")),
            ),
          )
          .toExist();

        // Removing the search chip replaces URL on /:ws/calendar WITHOUT ?q= and keeps Display unmarked.
        calendarScene
          .click(
            HtmlLocator.role("button", {
              name: tr.t("Lists.remove", { property: tr.t("Lists.filter") }),
            }),
          )
          .expectHas(
            Router.replace(
              AppRoute,
              AppRoute.WorkspaceCalendar({
                params: { workspaceId: wsId },
                search: {
                  channel: "acc_deleted_99",
                  queue: "queue_deleted_99",
                  tag: "tag_deleted_99",
                },
              }),
            ),
          )
          .resolve(Router.Replace, "navigated");

        // Clearing all Calendar filters stays on /:ws/calendar (no query params).
        calendarScene
          .click(HtmlLocator.role("button", { name: tr.t("Lists.clear") }))
          .expectHas(
            Router.replace(
              AppRoute,
              AppRoute.WorkspaceCalendar({ params: { workspaceId: wsId }, search: {} }),
            ),
          )
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: [] }] as never)
          .expect(Locator.attr("data-slot", "active-filters-bar"))
          .toBeAbsent();

        // Verify live DOM marked state on /:ws/calendar: Filter is marked for unknown IDs,
        // Display stays unmarked both while filtering and after clearing filters.
        const calendarLayers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          Router.memory({ routes: AppRoute, url: `/${wsId}/calendar?channel=acc_deleted_99` }),
          PublishingUI.List.toLayer(
            Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
          ),
          PublishingUI.Shelf.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  defaultQueue: null,
                  defaultSignatures: [],
                  endedFollowUpRule: [],
                  endedRecyclingRule: [],
                  feed: [],
                  followUpRule: [],
                  queue: [],
                  recyclingRule: [],
                  set: [],
                  signature: [],
                  tag: [],
                }),
              } as never),
            ),
          ),
          PublishingUI.TagCard.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() } as never)),
          ),
          PublishingUI.Timetable.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() } as never)),
          ),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.some(sampleRoster) })),
          ),
          CurrentCalendarDayQuery.toLayer(
            Effect.succeed(() => Effect.succeed(CalendarDay.make("2026-12-07"))),
          ),
          PublishingUI.CancelPost.toLayer(Effect.succeed(() => Effect.die("unused"))),
          PublishingUI.DeletePost.toLayer(Effect.succeed(() => Effect.die("unused"))),
          PublishingUI.UnschedulePost.toLayer(Effect.succeed(() => Effect.die("unused"))),
          ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
        );
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PostsPage, {
            defaultLayout: "calendar",
            initialChannel: "acc_deleted_99",
            initialLayout: "calendar",
            initialTab: "all",
            locale: "en",
            workspaceId: wsId,
          });

          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Posts.List.filters") }))
            .toHaveAttribute("data-marked", "");
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Lists.display") }))
            .toHaveAttribute("data-marked", false);
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.clear") }));
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Posts.List.filters") }))
            .toHaveAttribute("data-marked", false);
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Lists.display") }))
            .toHaveAttribute("data-marked", false);
        }).pipe(Effect.provide(calendarLayers), Effect.scoped);

        // List -> Calendar -> List preserves List tab, status/outcome, sort, and groupBy across FollowedAddress.
        const listScene = yield* HtmlScene.make(PostsPage, {
          defaultLayout: "list",
          initialGroupBy: "none",
          initialLayout: "list",
          initialOutcome: "failed",
          initialQuery: "launch",
          initialSort: "scheduledAsc",
          initialStatus: "finished",
          initialTab: "all",
          locale: "en",
          workspaceId: wsId,
        });
        listScene
          .loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never)
          .loaded("posts", [{ cursor: null, entries: [] }] as never)
          .loaded("today", CalendarDay.make("2026-12-07"));

        // Switch List -> Calendar; FollowedAddress receives Calendar URL with default list-only fields.
        listScene
          .childEmit(IconPopover, "posts-display-popover", IconPopoverEvents.RequestedOpen())
          .childEmit(
            ToggleGroup,
            "posts-display-layout",
            ToggleGroupEvents.Toggled({ value: ["calendar"] }),
          )
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: [] }] as never)
          .props((props: Parameters<typeof PostsPage>[1]["props"]) => ({
            ...props,
            initialGroupBy: null,
            initialLayout: "calendar" as const,
            initialOutcome: null,
            initialSort: null,
            initialStatus: null,
            initialTab: "all",
          }))
          .subscription(
            `posts-view-address:${JSON.stringify("calendar|all||||||createdDesc|status|launch")}`,
            {
              _tag: "FollowedAddress",
              channelIds: [],
              groupBy: "status",
              layout: "calendar",
              outcome: "",
              queueIds: [],
              search: "launch",
              sort: "createdDesc",
              status: "",
              tab: "all",
              tagIds: [],
            } as never,
          );

        // Switch Calendar -> List: URL and UI restore status=finished, outcome=failed, sort=scheduledAsc, group=none!
        listScene
          .childEmit(IconPopover, "posts-display-popover", IconPopoverEvents.RequestedOpen())
          .childEmit(
            ToggleGroup,
            "posts-display-layout",
            ToggleGroupEvents.Toggled({ value: ["list"] }),
          )
          .expectHas(
            Router.replace(
              AppRoute,
              AppRoute.WorkspacePosts({
                params: { workspaceId: wsId },
                search: {
                  group: "none",
                  outcome: "failed",
                  q: "launch",
                  sort: "scheduledAsc",
                  status: "finished",
                },
              }),
            ),
          )
          .resolve(Router.Replace, "navigated")
          .loaded("posts", [{ cursor: null, entries: [] }] as never);

        // Trimmed-equal FollowedAddress search update leaves trailing space intact.
        listScene
          .props((props: Parameters<typeof PostsPage>[1]["props"]) => ({
            ...props,
            initialGroupBy: "none",
            initialLayout: "list" as const,
            initialOutcome: "failed",
            initialSort: "scheduledAsc",
            initialStatus: "finished",
            initialTab: "all",
          }))
          .type(Locator.attr("name", "posts-search"), "launch ")
          .subscription(
            `posts-view-address:${JSON.stringify("list|all|finished|failed||||scheduledAsc|none|launch")}`,
            {
              _tag: "FollowedAddress",
              channelIds: [],
              groupBy: "none",
              layout: "list",
              outcome: "failed",
              queueIds: [],
              search: "launch",
              sort: "scheduledAsc",
              status: "finished",
              tab: "all",
              tagIds: [],
            } as never,
          )
          .expect(Locator.attr("name", "posts-search"))
          .toHaveValue("launch ");
      }),
  );

  it.effect(
    "ChannelsPage Filter popover renders Lists.noMatch, uses Clear filters footer, clears ?q= on search chip removal, and ignores trimmed-equal FollowedAddress search",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const scene = yield* HtmlScene.make(ChannelsPage, {
          initialQuery: "northwind",
          locale: "en",
          workspaceId: wsId,
        });

        scene.loaded("roster", { cursor: 1, state: Option.some(sampleRoster) } as never);

        // Open Filter popover -> footer says "Clear filters"; searching unmatched query shows Lists.noMatch.
        scene
          .childEmit(IconPopover, "channels-filter-popover", IconPopoverEvents.RequestedOpen())
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "filter-popover-footer"),
              HtmlLocator.role("button", { name: tr.t("Lists.clearFilters") }),
            ),
          )
          .toExist()
          .type(
            Locator.inside(
              Locator.attr("data-slot", "filter-popover"),
              HtmlLocator.role("searchbox", { name: tr.t("Lists.filter") }),
            ),
            "zzz-no-channel",
          )
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "filter-popover"),
              Locator.text(tr.t("Lists.noMatch", { query: "zzz-no-channel" })),
            ),
          )
          .toExist();

        // Removing the search chip replaces URL without ?q=.
        scene
          .click(
            HtmlLocator.role("button", {
              name: tr.t("Lists.remove", { property: tr.t("Lists.filter") }),
            }),
          )
          .expectHas(
            Router.replace(
              AppRoute,
              AppRoute.WorkspaceChannels({ params: { workspaceId: wsId }, search: {} }),
            ),
          )
          .resolve(Router.Replace, "navigated");

        // Trimmed-equal FollowedAddress search update leaves typed trailing space untouched.
        scene
          .type(
            HtmlLocator.role("searchbox", { name: tr.t("ChannelsPage.catalogue.search") }),
            "northwind ",
          )
          .subscription(`channels-address:${JSON.stringify("all||||added|asc|northwind")}`, {
            _tag: "FollowedAddress",
            categories: [],
            direction: "asc",
            features: [],
            order: "added",
            platforms: [],
            search: "northwind",
            view: "all",
          } as never)
          .expect(HtmlLocator.role("searchbox", { name: tr.t("ChannelsPage.catalogue.search") }))
          .toHaveValue("northwind ");
      }),
  );
});
